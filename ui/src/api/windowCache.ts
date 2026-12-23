// The desktop app's windows are each a page with a cache of its own. One that
// needs what another has takes a copy, instead of listing it from the cluster
// again: a tab torn off shows what it showed. From then on each window's
// cache is kept current by its own watch, which starts from the version the
// copy was at (`./watch`), or lists again where the cluster has forgotten it.
//
// A tab torn off takes all of it at once, before its window's first paint
// (`./windowHandover`); a window asks a query at a time for anything else.
//
// Copies go from memory to memory, over a BroadcastChannel, and only between
// windows of the app: one user's, on their own machine, whose server lets in
// no other browser. A browser's tabs never ask.

import { hashKey, type Query, type QueryClient, type QueryFunctionContext, type QueryKey } from "@tanstack/react-query"
import { drawsWindowBar } from "@/lib/desktopWindow"
import { newTabId, otherWindowCount, windowName } from "@/lib/tabs"
import type { BackendConfig } from "./http"
import { isList, isShareable, queryKeys, sharedWhileFreshMs, UNWATCHABLE_GROUPS } from "./queryKeys"
import { watchFailed } from "./watch"
import { onTakeOver, type HandedOver } from "./windowHandover"
import type { Backend } from "./client"
import type { ListResult } from "./types"

/** How long a window waits for another to say it has something, before it asks the cluster: one busy rendering may not answer. */
const ANSWER_MS = 50
/** How long it waits for the copy itself, once one said so. */
const COPY_MS = 1_000
/** How many objects a window torn off is handed at once: more would hold up both. It asks for the rest a list at a time. */
const HANDOVER_OBJECTS = 10_000
/** How old a list that is only polled may be to be handed over: shown until its next poll, which is at once. */
const POLLED_MS = 30_000

type Message =
  /** Does anyone have this query's data? `key` is its hash. */
  | { type: "ask"; id: string; key: string }
  /** An answer to it, from the window `from`. */
  | { type: "have"; id: string; from: string }
  | { type: "none"; id: string }
  /** The one window picked is to send it. */
  | { type: "send"; id: string; key: string; to: string }
  | { type: "copy"; id: string; data: unknown }

const me = newTabId()
const waiting = new Map<string, (m: Message) => void>()
let shared: QueryClient | undefined
let channel: BroadcastChannel | undefined

function open(): BroadcastChannel {
  if (channel) return channel
  channel = new BroadcastChannel("kubernetic:cache")
  channel.onmessage = (e: MessageEvent<Message>) => {
    const m = e.data
    if (m.type === "ask") say(dataFor(m.key) === undefined ? { type: "none", id: m.id } : { type: "have", id: m.id, from: me })
    else if (m.type !== "send") waiting.get(m.id)?.(m)
    else if (m.to === me) say({ type: "copy", id: m.id, data: dataFor(m.key) })
  }
  return channel
}

const say = (m: Message) => open().postMessage(m)

/**
 * What this window has of a query to give: a whole answer, as good as the
 * cluster's own. Not one that failed, was partial, is to be fetched again, or
 * is only polled; and never a Secret's values (`isShareable`).
 */
function dataFor(key: string): unknown {
  const q = shared?.getQueryCache().get(key)
  return q && isShareable(q.queryKey) ? answerOf(q) : undefined
}

function answerOf(q: Query): unknown {
  if (q.state.status !== "success" || q.state.isInvalidated || watchFailed(q)) return undefined
  // Not watched, so only as good as it is recent.
  const fresh = sharedWhileFreshMs(q.queryKey)
  if (fresh !== undefined && q.isStaleByTime(fresh)) return undefined
  if ((q.state.data as Partial<ListResult> | undefined)?.errors?.length) return undefined
  return q.state.data
}

let config: BackendConfig | undefined
/** Keeps the backend's configuration, for a window torn off this one. */
export const keepConfig = (c: BackendConfig) => void (config = c)

/** Whether a query is metrics-server's (`kubectl top`), which is polled at once by whoever shows it: good to start from. */
const isRecentPoll = (q: Query) => q.queryKey[0] === "k8s" && UNWATCHABLE_GROUPS.has(String(q.queryKey[1])) && isList(q) && !q.isStaleByTime(POLLED_MS)

/** What a window torn off this one starts with. */
function handover(): HandedOver | undefined {
  const who = shared?.getQueryCache().get<Awaited<ReturnType<Backend["whoami"]>>>(hashKey(queryKeys.whoami()))
  if (!shared || !config || !who?.state.data) return undefined
  const queries: HandedOver["queries"] = [{ key: who.queryKey, data: who.state.data, at: who.state.dataUpdatedAt }]
  let room = HANDOVER_OBJECTS
  for (const q of shared.getQueryCache().getAll()) {
    if (!isShareable(q.queryKey) && !isRecentPoll(q)) continue
    const data = answerOf(q)
    const size = (data as Partial<ListResult> | undefined)?.items?.length ?? 1
    if (data === undefined || size > room) continue
    room -= size
    queries.push({ key: q.queryKey, data, at: q.state.dataUpdatedAt })
  }
  return { config, user: who.state.data.user, queries }
}

/** Answers the app's other windows from the cache of `qc`; returns what stops it. */
export function shareCache(qc: QueryClient): () => void {
  if (!drawsWindowBar()) return () => {}
  shared = qc
  open()
  const stop = onTakeOver(windowName(), handover)
  return () => {
    stop()
    if (shared === qc) shared = undefined
  }
}

function copyFromOthers(key: string, others: number): Promise<unknown> {
  return new Promise((resolve) => {
    const id = newTabId()
    let none = 0
    let picked = false
    const done = (data?: unknown) => {
      clearTimeout(timer)
      waiting.delete(id)
      resolve(data)
    }
    let timer = setTimeout(done, ANSWER_MS)
    waiting.set(id, (m) => {
      if (m.type === "copy") done(m.data)
      else if (m.type === "none" && ++none >= others && !picked) done()
      else if (m.type === "have" && !picked) {
        picked = true
        clearTimeout(timer)
        timer = setTimeout(done, COPY_MS)
        say({ type: "send", id, key, to: m.from })
      }
    })
    say({ type: "ask", id, key })
  })
}

/**
 * A query's `fetch`, but for its first load while the app has other windows:
 * then a copy of theirs, if one has it. Fetching again always goes to the
 * cluster.
 */
export const orFromOtherWindow =
  <T>(fetch: () => Promise<T>) =>
  ({ client, queryKey }: QueryFunctionContext<QueryKey>): Promise<T> => {
    const q = client.getQueryCache().get(hashKey(queryKey))
    const first = q?.state.data === undefined && !q?.state.errorUpdateCount && !q?.state.fetchFailureCount
    const others = first && drawsWindowBar() && isShareable(queryKey) ? otherWindowCount() : 0
    if (!others) return fetch()
    return copyFromOthers(hashKey(queryKey), others).then((data) => (data === undefined ? fetch() : (data as T)))
  }
