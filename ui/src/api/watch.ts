// Keeps the query cache in step with the clusters by watching, instead of
// listing again on an interval.
//
// A list or object query carries what to watch in `meta.watch` (the hooks set
// it). While some component observes it, a watch runs from the
// resourceVersions its data came with, and each change is patched into the
// cached data; when the last observer goes (the page is left), the watch
// stops, and the data stays cached with how far it had come. Coming back
// shows the cached data at once and resumes the watch from there, replaying
// what changed meanwhile, without listing again. Only when the cluster no
// longer has that history (410), or the watch fails, is the list fetched again.
//
// A container's logs work the same way: the query fetches the last lines,
// then follows the log from the last one, and resumes from there after the
// page is left and come back to.
//
// The cache is the only one the IDP keeps: it is per user (the query client
// is), and everything in it came from requests the cluster authorized as them.

import type { Query, QueryClient } from "@tanstack/react-query"
import { api } from "./client"
import { isList, queryKeys } from "./queryKeys"
import { ApiError, type ClusterObject, type ListQuery, type ListResult, type ObjectRef, type WatchEvent, type WatchTarget } from "./types"
import { IDP_GROUP } from "./idp"

/** What a query watches, as its `meta.watch`. */
export type WatchSpec = { list: ListQuery } | { object: ObjectRef } | { logs: { ref: ObjectRef; container: string } }

/** A watch stops this long after its last observer goes, so a re-render or a quick back-and-forth keeps it. */
const LINGER_MS = 2_000
/** Events are patched into the cache in batches, so a burst renders once. */
const FLUSH_MS = 100
/** After a watch fails, the query polls; watching is tried again after this long. */
const RETRY_MS = { unavailable: 10_000, forbidden: 5 * 60_000 }

/**
 * What a container's cached log may hold: the newest lines up to both
 * bounds, dropping the oldest. With the backend cutting any line at 64KiB,
 * one log is at most about 1MiB in memory (JS strings are UTF-16), however
 * chatty the container. The backend's first answer is as many lines
 * (`LogTail` in backend/internal/app/service.go).
 */
export const MAX_LOG_LINES = 1_000
export const MAX_LOG_CHARS = 512 * 1024

/** The newest lines of `lines` within MAX_LOG_LINES and MAX_LOG_CHARS. */
export function capLogs(lines: string[]): string[] {
  let start = Math.max(0, lines.length - MAX_LOG_LINES)
  let chars = 0
  for (let i = lines.length - 1; i >= start; i--) {
    chars += lines[i].length
    if (chars > MAX_LOG_CHARS) {
      start = i + 1
      break
    }
  }
  return start ? lines.slice(start) : lines
}

interface Entry {
  stop?: () => void
  /**
   * Where the running stream started, as `startKey` says: fresh data from a
   * fetch that would start elsewhere (a fan-out gained a cluster, logs were
   * fetched again) restarts it.
   */
  key: string
  /** Set while the query polls because watching failed; watching is retried after `retryAt`. */
  failed?: { retryAt: number }
  linger?: ReturnType<typeof setTimeout>
  /** Watch events, or log lines, not yet in the cache. */
  pending: unknown[]
  flush?: ReturnType<typeof setTimeout>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyQuery = Query<any, any, any, any>

// Per Query object, so separate QueryClients (one per story) never share state.
const entries = new WeakMap<AnyQuery, Entry>()

const specOf = (q: Query) => q.meta?.watch as WatchSpec | undefined

/**
 * Whether a watchable query falls back to polling: its watch failed, or it
 * can't run one. Its data is then only as fresh as its last fetch.
 */
export function watchFailed(q: AnyQuery): boolean {
  return !!entries.get(q)?.failed
}

/**
 * Whether a query's last fetch got no answer: its cluster, or the portal's
 * backend, couldn't be reached or broke (5xx). It may answer next time, and
 * nothing else would say when: no watch runs without data to start from, and
 * the cluster's status is probed too seldom to show a short outage. An answer
 * (401, 403, 404…) is one, and asking again would only get it again.
 */
export function unanswered(q: AnyQuery): boolean {
  return q.state.status === "error" && isUnanswered(q.state.error)
}

const isUnanswered = (err: unknown) => ((err as Partial<ApiError> | null)?.status ?? 500) >= 500

/** Whether a watch keeps this query's data current, so a mutation needn't refetch it. */
export function isWatched(q: AnyQuery): boolean {
  return !!entries.get(q)?.stop
}

function targetOf(qc: QueryClient, spec: { list: ListQuery } | { object: ObjectRef }, data: unknown): WatchTarget | undefined {
  if ("list" in spec) {
    const rvs = (data as ListResult | undefined)?.resourceVersions
    return rvs && Object.keys(rvs).length ? { ...spec.list, ...(spec.list.named ? { name: spec.list.named } : {}), resourceVersions: rvs } : undefined
  }
  const rv = (data as ClusterObject | undefined)?.metadata?.resourceVersion
  const { name, ...type } = spec.object
  return rv ? { ...type, name, resourceVersions: { [spec.object.cluster]: listVersionHolding(qc, spec.object, rv) ?? rv } } : undefined
}

/**
 * The version of a cached list that holds `ref` at `rv`: as of it, the
 * object was as it is, so its watch starts there. Its own version is when it
 * last changed, which the cluster may have long forgotten, answering 410.
 */
function listVersionHolding(qc: QueryClient, ref: ObjectRef, rv: string): string | undefined {
  for (const q of qc.getQueryCache().findAll({ queryKey: queryKeys.type(ref.group, ref.resource), predicate: isList })) {
    const list = q.state.data as Partial<ListResult> | undefined
    const at = list?.resourceVersions?.[ref.cluster]
    if (!at || !list?.items) continue
    const obj = list.items.find((o) => o.$cluster === ref.cluster && o.metadata.name === ref.name && (o.metadata.namespace ?? "") === (ref.namespace ?? ""))
    if (obj?.metadata.resourceVersion === rv) return at
  }
}

const LOG_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/

/** When a line was written, from the timestamp it carries, in ms. */
function timeOf(line: string): number | undefined {
  const m = LOG_TIME.exec(line)
  return m ? Date.parse(m[0]) : undefined
}

/** Where to follow a log from: its last line's time, or when it was fetched if it has none. */
function sinceOf(lines: string[], fetchedAt: number): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const at = timeOf(lines[i])
    if (at !== undefined) return new Date(at).toISOString()
  }
  return new Date(fetchedAt).toISOString()
}

/**
 * Appends followed lines. A stream resumes from the start of its last line's
 * second (that's all the API takes), so it sends that second again: lines
 * older than the last one are dropped, and lines of its very moment kept only
 * if new.
 */
function appendLogs(old: string[], incoming: string[]): string[] {
  let last: number | undefined
  for (let i = old.length - 1; i >= 0 && last === undefined; i--) last = timeOf(old[i])
  const boundary = new Set(old.slice(-200))
  const fresh = incoming.filter((line) => {
    const at = timeOf(line)
    if (at === undefined || last === undefined || at > last) return true
    return at === last && !boundary.has(line)
  })
  return fresh.length ? capLogs([...old, ...fresh]) : old
}

/** Where a stream over `data` would start; a fetch that moves it restarts the stream. */
function startKey(spec: WatchSpec, q: Query): string {
  if ("logs" in spec) return sinceOf((q.state.data as string[] | undefined) ?? [], q.state.dataUpdatedAt)
  // Only a fan-out list's clusters matter: a watch carries on over a newer list of the same ones.
  if (!("list" in spec)) return ""
  return Object.keys((q.state.data as ListResult | undefined)?.resourceVersions ?? {})
    .sort()
    .join(",")
}

const sameObject = (a: ClusterObject, b: ClusterObject) =>
  a.$cluster === b.$cluster && a.metadata.name === b.metadata.name && (a.metadata.namespace ?? "") === (b.metadata.namespace ?? "")

// The order the backend lists in.
const byLocation = (a: ClusterObject, b: ClusterObject) =>
  (a.metadata.namespace ?? "").localeCompare(b.metadata.namespace ?? "") || a.metadata.name.localeCompare(b.metadata.name) || a.$cluster.localeCompare(b.$cluster)

function applyToList(data: ListResult, events: WatchEvent[]): ListResult {
  let items = data.items
  const resourceVersions = { ...data.resourceVersions }
  for (const e of events) {
    if (e.resourceVersion) resourceVersions[e.cluster] = e.resourceVersion
    if (e.type === "BOOKMARK" || !e.object) continue
    const obj = e.object
    items = items.filter((o) => !sameObject(o, obj))
    if (e.type !== "DELETED") items.push(obj)
  }
  if (items !== data.items) items.sort(byLocation)
  return { ...data, items, resourceVersions }
}

/**
 * Starts keeping the cache of `qc` current with watches. Returns a function
 * that stops every watch it started.
 */
export function connectWatches(qc: QueryClient): () => void {
  const cache = qc.getQueryCache()
  const live = new Set<Query>()

  const stop = (q: Query) => {
    const e = entries.get(q)
    if (!e) return
    clearTimeout(e.linger)
    clearTimeout(e.flush)
    e.linger = e.flush = undefined
    e.stop?.()
    e.stop = undefined
    e.pending = []
    live.delete(q)
  }

  const flush = (q: Query) => {
    const e = entries.get(q)
    const spec = specOf(q)
    if (!e || !spec) return
    e.flush = undefined
    const pending = e.pending.splice(0)
    if (!pending.length) return
    if ("logs" in spec) {
      qc.setQueryData<string[]>(q.queryKey, (d) => d && appendLogs(d, pending as string[]))
      return
    }
    const events = pending as WatchEvent[]
    if ("list" in spec) {
      qc.setQueryData<ListResult>(q.queryKey, (d) => d && applyToList(d, events))
      // Objects open elsewhere see the change too, without a GET of their own;
      // not from a metadata-only list, whose objects are only part of theirs.
      for (const ev of spec.list.metadataOnly ? [] : events) {
        const o = ev.object
        if (!o || ev.type === "BOOKMARK") continue
        const key = queryKeys.object({ ...spec.list, cluster: o.$cluster, namespace: o.metadata.namespace, name: o.metadata.name })
        if (ev.type === "DELETED") qc.invalidateQueries({ queryKey: key, exact: true })
        else if (qc.getQueryData(key)) qc.setQueryData(key, o)
      }
      // A cluster joined or left the fleet: fan-out lists list again, to watch it too.
      if (spec.list.group === IDP_GROUP && spec.list.resource === "clusters" && events.some((ev) => ev.type === "ADDED" || ev.type === "DELETED")) {
        qc.invalidateQueries({ queryKey: queryKeys.all, predicate: (x) => x.queryKey[3] === "list" && String(x.queryKey[4]).includes("*") })
      }
      return
    }
    const last = events.filter((ev) => ev.type !== "BOOKMARK").pop()
    if (last?.type === "DELETED") {
      // Fetching it again answers 404, as it should.
      stop(q)
      qc.invalidateQueries({ queryKey: q.queryKey, exact: true })
    } else if (last?.object) {
      qc.setQueryData(q.queryKey, last.object)
    }
  }

  const fail = (q: Query, err: ApiError) => {
    const e = entries.get(q)
    if (!e) return
    flush(q)
    stop(q)
    if (err.status !== 410) {
      // Poll until watching works again.
      const wait = err.status === 403 || err.status === 405 ? RETRY_MS.forbidden : RETRY_MS.unavailable
      e.failed = { retryAt: Date.now() + wait }
    }
    // 410: the history is gone, list again and watch from there. Otherwise list
    // again now, and the poll it falls back to starts with that fetch.
    qc.invalidateQueries({ queryKey: q.queryKey, exact: true })
  }

  const start = (q: Query) => {
    const spec = specOf(q)
    if (!spec) return
    let e = entries.get(q)
    if (!e) entries.set(q, (e = { key: "", pending: [] }))
    const entry = e
    const receive = (items: unknown[]) => {
      // A stream that stopped may still have messages in flight.
      if (!entry.stop) return
      entry.pending.push(...items)
      entry.flush ??= setTimeout(() => flush(q), FLUSH_MS)
    }
    const failed = (err: ApiError) => {
      if (!entry.stop) return
      entry.stop = undefined
      fail(q, err)
    }
    if ("logs" in spec) {
      entry.key = startKey(spec, q)
      live.add(q)
      entry.stop = api.followLogs(spec.logs.ref, spec.logs.container, entry.key, {
        onLines: receive,
        // The container exited or restarted: poll until it writes again.
        onEnd: () => failed(new ApiError(503, "Ended", "the container stopped writing")),
        onError: failed,
      })
    } else {
      const target = targetOf(qc, spec, q.state.data)
      if (!target) {
        // Nothing answered (every cluster of a fan-out failed): poll.
        entry.failed = { retryAt: Date.now() + RETRY_MS.unavailable }
        return
      }
      entry.key = startKey(spec, q)
      live.add(q)
      entry.stop = api.watch(target, { onEvent: (ev) => receive([ev]), onError: failed })
    }
    // Started again after failing: polling stops with the next result.
    entry.failed = undefined
  }

  /** Watch while observed and there is data to start from; stop a little after the last observer goes. */
  const sync = (q: Query) => {
    if (!specOf(q)) return
    const e = entries.get(q)
    if (q.getObserversCount() === 0) {
      if (e?.stop && !e.linger) {
        e.linger = setTimeout(() => {
          e.linger = undefined
          if (q.getObserversCount() === 0) stop(q)
        }, LINGER_MS)
      }
      return
    }
    if (e?.linger) {
      clearTimeout(e.linger)
      e.linger = undefined
    }
    if (e?.stop || !q.state.data) return
    if (e?.failed && Date.now() < e.failed.retryAt) return
    start(q)
  }

  /** Fresh data from a fetch: start from it, or again when it moved where to start (a fan-out's clusters, logs fetched anew). */
  const fetched = (q: Query) => {
    const e = entries.get(q)
    const spec = specOf(q)
    if (e?.stop && spec) {
      if (startKey(spec, q) === e.key) return
      stop(q)
    }
    sync(q)
  }

  // What a query without data failed with, while it is on screen and asked again.
  const unansweredWith = new WeakMap<Query, Error>()
  /**
   * A query without data forgets its error as it is fetched again, so one
   * asked every few seconds would blink between its error and a skeleton.
   * Keep the error until something answers.
   */
  const keepError = (q: Query, action: "fetch" | "error" | "success") => {
    const err = unansweredWith.get(q)
    if (action === "fetch") {
      if (err && q.state.status === "pending") q.setState({ status: "error", error: err })
    } else if (unanswered(q) && q.state.error) unansweredWith.set(q, q.state.error)
    else unansweredWith.delete(q)
  }

  const unsubscribe = cache.subscribe((ev) => {
    switch (ev.type) {
      case "observerAdded":
      case "observerRemoved":
        // Left: coming back loads it as new.
        if (ev.query.getObserversCount() === 0) unansweredWith.delete(ev.query)
        sync(ev.query)
        break
      case "updated":
        if (ev.query.meta?.keepError && (ev.action.type === "fetch" || ev.action.type === "error" || ev.action.type === "success")) keepError(ev.query, ev.action.type)
        // `manual` is our own setQueryData: nothing to do.
        if (ev.action.type === "success" && !ev.action.manual) fetched(ev.query)
        break
      case "removed":
        stop(ev.query)
        entries.delete(ev.query)
        break
    }
  })
  // Queries already observed when this connects.
  for (const q of cache.getAll()) sync(q)

  return () => {
    unsubscribe()
    for (const q of [...live]) stop(q)
  }
}
