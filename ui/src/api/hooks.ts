import { hashKey, keepPreviousData, queryOptions, useMutation, useQueries, useQuery, useQueryClient, type Query, type QueryClient, type QueryKey, type UseQueryResult } from "@tanstack/react-query"
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { can, type AccessTarget } from "@/lib/access"
import { isCustomized, parseApiVersion } from "@/lib/k8s"
import { splitNamespaces } from "@/lib/names"
import { api, metadataOnly } from "./client"
import { IDP_GROUP, LOCAL_MODE, type Verb } from "./idp"
import { DEPENDENT_TYPES, DISCOVERY_STALE_MS, isList, isSlimList, PACKAGES_GROUP, PACKAGES_STALE_MS, promStaleMs, queryKeys, UNWATCHABLE_GROUPS } from "./queryKeys"
import { WHOLE, type ClusterObject, type K8sObject, type ListQuery, type ListResult, type ObjectRef, type PortForward, type PortForwardTarget, type ResourceType, type TableColumn, type Update } from "./types"
import { capLogs, isWatched, unanswered, watchFailed, type WatchSpec } from "./watch"
import { orFromOtherWindow } from "./windowCache"

/**
 * How often what can't be watched is fetched again: a list whose watch failed
 * (say, the user may list but not watch), a fan-out missing clusters, the logs
 * of a container that isn't running, anything that got no answer. The next
 * fetch waits for the one before, however long a cluster takes to fail.
 */
export const POLL_INTERVAL = 5_000

/**
 * Lists, objects and logs are watched while on screen (see `./watch`): their
 * cached data is current, so it never goes stale and is never polled, and
 * coming back to a page reuses it rather than fetching again. They fall back
 * to polling when their watch fails, or their fetch gets no answer.
 */
function watched<T>(spec: WatchSpec | null) {
  return {
    meta: spec ? { watch: spec, keepError: true } : undefined,
    staleTime: (q: Query<T, Error, T, QueryKey>) => (watchFailed(q) ? 0 : Infinity),
    refetchInterval: (q: Query<T, Error, T, QueryKey>) => (watchFailed(q) || unanswered(q) || !!(q.state.data as Partial<ListResult> | undefined)?.errors?.length ? POLL_INTERVAL : false),
  }
}

/** A list's freshness: watched, or polled while on screen where it can't be, never asking. */
function listFreshness(q: ListQuery | null) {
  if (q?.group === PACKAGES_GROUP) return { staleTime: PACKAGES_STALE_MS }
  if (q && UNWATCHABLE_GROUPS.has(q.group)) return { staleTime: 0, refetchInterval: POLL_INTERVAL }
  return watched<ListResult>(q ? { list: q } : null)
}

/**
 * A Secret's values are never kept: an object asked `whole` of a type that
 * otherwise comes by its metadata alone leaves the cache with the last screen
 * showing it (its YAML tab, an edit), rather than waiting there to be come
 * back to. Its metadata, which is all its lists and other screens hold, is
 * cached as any type's is.
 */
function unkept(t: { group: string; resource: string; [WHOLE]?: true } | null) {
  return t?.[WHOLE] && metadataOnly({ group: t.group, resource: t.resource }) ? { gcTime: 0 } : {}
}

/**
 * The object as a list already in the cache has it, to show without a GET of
 * its own. Never from a metadata-only list, which has only part of it.
 */
function fromCachedLists(qc: QueryClient, ref: ObjectRef): { data: ClusterObject; updatedAt: number } | undefined {
  for (const q of qc.getQueryCache().findAll({ queryKey: queryKeys.type(ref.group, ref.resource), predicate: (x) => isList(x) && !isSlimList(x) })) {
    const items = (q.state.data as Partial<ListResult> | undefined)?.items
    const obj = items?.find((o) => o.$cluster === ref.cluster && o.metadata.name === ref.name && (o.metadata.namespace ?? "") === (ref.namespace ?? ""))
    if (obj) return { data: obj, updatedAt: q.state.dataUpdatedAt }
  }
}

export function useWhoami() {
  return useQuery({ queryKey: queryKeys.whoami(), queryFn: api.whoami, staleTime: 60_000 })
}

/** The license notices the binary carries: they never change while it runs, so they are fetched once, when asked for. */
export function useLicenses(enabled = true) {
  return useQuery({ queryKey: queryKeys.licenses(), queryFn: api.licenses, staleTime: Infinity, enabled })
}

/**
 * Whether a newer version is out. The backend checks once a day and keeps
 * what it found: this asks it again each hour, so a page left open learns of
 * it the same day. Not a resource, so polled, not watched.
 */
export function useUpdates(enabled = true) {
  return useQuery({
    queryKey: queryKeys.updates(),
    queryFn: api.updates,
    staleTime: 60 * 60_000,
    // While one installs, how far it has got; while the app finds out how it is updated, its answer.
    refetchInterval: (q) => (installing(q.state.data?.latest) ? 500 : q.state.data?.latest?.undecided ? 1000 : 60 * 60_000),
    enabled,
  })
}

/** Whether an update is being installed: asked for, and neither failed nor done. */
export const installing = (update: Update | undefined): boolean => !!update?.install && update.install.phase !== "failed"

/** Checks for a newer version now, because the user asked: run locally only. What it finds is `useUpdates`' from then on. */
export function useCheckForUpdates() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: api.checkUpdates, onSuccess: (found) => qc.setQueryData(queryKeys.updates(), found) })
}

/** Installs the newer version in the app's place and reopens it; `useUpdates` says how far it has got. */
export function useInstallUpdate() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: api.installUpdate, onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.updates() }) })
}

export function useAccess() {
  return useWhoami().data?.access
}

/** Whether the current user may perform `verb`. False while permissions load. */
export function useCan(verb: Verb, target: AccessTarget | undefined): boolean {
  const access = useAccess()
  return !!target && can(access, verb, target)
}

/** A cluster's types, asked again while it doesn't answer. */
export const discoveryOptions = (cluster: string) => ({
  queryKey: queryKeys.discovery(cluster),
  queryFn: orFromOtherWindow(() => api.discovery(cluster)),
  staleTime: DISCOVERY_STALE_MS,
  meta: { keepError: true },
  refetchInterval: (q: Query<ResourceType[], Error, ResourceType[], QueryKey>) => (unanswered(q) ? POLL_INTERVAL : false),
})

export function useDiscovery(cluster: string | undefined) {
  return useQuery({ ...discoveryOptions(cluster ?? ""), enabled: !!cluster && !cluster.includes("*") })
}

/**
 * A PromQL range query on a cluster's Prometheus, as the user, over the
 * `seconds` ending now, a point every `step`. Keyed by range, not by time: a
 * refetch (every step, at most every 30s) slides the window, and a new range
 * keeps the last answer on screen until its own arrives. `null` asks nothing.
 * `source` names one of the cluster's `spec.metrics`; omitted, its default.
 */
export function usePromRange(cluster: string | undefined, query: string | null, seconds: number, step: number, source?: string) {
  return useQuery(promRangeOptions(cluster, query, seconds, step, source))
}

/** `usePromRange`'s query, for `useQueries` over several. */
export function promRangeOptions(cluster: string | undefined, query: string | null, seconds: number, step: number, source?: string) {
  return {
    queryKey: queryKeys.promRange(cluster ?? "", query ?? "", seconds, step, source),
    queryFn: orFromOtherWindow(() => {
      // Step-aligned, so a refetch shifts the points by whole steps.
      const end = Math.floor(Date.now() / 1000 / step) * step
      return api.queryRange(cluster!, { source: source || undefined, query: query!, start: end - seconds, end, step })
    }),
    enabled: !!cluster && !!query,
    staleTime: promStaleMs(step),
    refetchInterval: promStaleMs(step),
    placeholderData: keepPreviousData,
    retry: false,
  }
}

/** How many clusters the installation reaches, and how many are registered (see `Backend.license`); null where nothing is limited. */
export function useLicense() {
  return useQuery({ queryKey: queryKeys.license(), queryFn: api.license, enabled: !LOCAL_MODE, staleTime: 30_000 })
}

/** The clusters a `Cluster` could register (see `Backend.clusterCandidates`). */
export function useClusterCandidates() {
  return useQuery({ queryKey: queryKeys.clusterCandidates(), queryFn: api.clusterCandidates, staleTime: DISCOVERY_STALE_MS })
}

/**
 * Looks for the cluster's Prometheus, as the user. It lists every Service and
 * asks each candidate, so it never runs on its own: `refetch` runs it, when
 * the user asks, and the cache keeps the answer.
 */
export function useMetricsDiscovery(cluster: string) {
  return useQuery({
    queryKey: queryKeys.metricsDiscovery(cluster),
    queryFn: () => api.discoverMetrics(cluster),
    enabled: false,
    staleTime: Infinity,
    retry: false,
  })
}

/**
 * The cluster's Sealed Secrets controllers, as the user, with the certificate
 * to seal for each. Asked again whenever a form opens: a controller renews its
 * key every 30 days.
 */
export function useSealingControllers(cluster: string | undefined) {
  return useQuery({
    queryKey: queryKeys.sealingControllers(cluster ?? ""),
    queryFn: () => api.sealingControllers(cluster!),
    enabled: !!cluster,
    staleTime: 60_000,
    retry: false,
  })
}

/**
 * The lists a query is: one per namespace where it names several (`a|b`),
 * each cached and watched as a list of that namespace alone (and shared with
 * screens of it), else itself.
 */
function perNamespace(q: ListQuery): ListQuery[] {
  const ns = splitNamespaces(q.namespace)
  return ns.length > 1 ? ns.map((namespace) => ({ ...q, namespace })) : [q]
}

/**
 * The list to ask for `q`. A metadata-only one is asked as it is, unless a
 * whole list of the same query is cached or on screen (for a widget that
 * reads more, or left from a screen before): that has all it needs, and is
 * watched once rather than beside a second list of the same objects. A
 * Secret's lists are metadata-only anyway: one entry for both.
 */
function resolveList(qc: QueryClient, q: ListQuery): ListQuery {
  if (!q.metadataOnly) return q
  const { metadataOnly: _, ...whole } = q
  void _
  if (metadataOnly(q)) return whole
  const there = qc.getQueryCache().get(hashKey(queryKeys.list(whole)))
  return there && (there.state.data !== undefined || there.getObserversCount() > 0) ? whole : q
}

/**
 * Whether what decides if a list may be metadata-only is known: the Views,
 * whose columns may read more than metadata (a `$usage` column), so a table
 * of their type lists them whole. While they load, nothing is asked by its
 * metadata alone that a table may yet ask for whole.
 */
function viewsKnown(qc: QueryClient): boolean {
  return qc
    .getQueryCache()
    .findAll({ queryKey: queryKeys.type(IDP_GROUP, "views"), predicate: isList })
    .every((q) => q.state.status !== "pending")
}

/**
 * `qs` as `resolveList` asks them, following the cache: a whole list of the
 * same query coming on screen takes a metadata-only one's place. `held`: a
 * metadata-only list isn't fetched until the Views are known, nor in the
 * render its queries change, when a widget rendered after this one (a table
 * beside a stat) may yet ask for it whole: one commit later, that one is
 * observed, and this one asks it too.
 */
function useResolvedLists(qs: ListQuery[]): { lists: ListQuery[]; held: boolean } {
  const qc = useQueryClient()
  const slim = qs.some((q) => q.metadataOnly)
  const subscribe = useCallback((changed: () => void) => (slim ? qc.getQueryCache().subscribe(changed) : () => {}), [qc, slim])
  // Which of them are asked whole, and whether the Views are known: a string, so a change of
  // anything else in the cache renders nothing.
  const state = useSyncExternalStore(subscribe, () =>
    slim ? `${viewsKnown(qc) ? "v" : "-"}${qs.map((q) => (resolveList(qc, q) === q ? "s" : "w")).join("")}` : "",
  )
  const asked = JSON.stringify(qs)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lists = useMemo(() => qs.map((q) => resolveList(qc, q)), [asked, state])
  const signature = `${asked}|${state[0] ?? ""}`
  const [settled, setSettled] = useState<string>()
  useEffect(() => setSettled(signature), [signature])
  return { lists, held: slim && (settled !== signature || !state.startsWith("v")) }
}

const listOptions = (q: ListQuery, held = false) => ({
  queryKey: queryKeys.list(q),
  queryFn: orFromOtherWindow(() => api.list(q)),
  enabled: !(held && q.metadataOnly),
  ...listFreshness(q),
  ...unkept(q),
})

/**
 * Several lists as one (a query's namespaces, a group's types): what they
 * hold, in their order. One that fails is said in `errors`, as a cluster of a
 * fan-out is, by its `label`; only if all do does the whole fail. What
 * several say alike of a cluster (it doesn't answer) is said once.
 */
export function mergeLists(qs: ListQuery[], results: UseQueryResult<ListResult>[], label = (q: ListQuery) => q.namespace): UseQueryResult<ListResult> {
  const first = results[0]
  const pending = results.some((r) => r.isPending)
  const failed = results.every((r) => r.isError)
  const data: ListResult | undefined =
    pending || failed
      ? undefined
      : {
          items: results.flatMap((r) => r.data?.items ?? []),
          columns: results.reduce<TableColumn[]>((cols, r) => [...cols, ...(r.data?.columns ?? []).filter((c) => !cols.some((x) => x.name === c.name))], []),
          errors: results
            .flatMap((r, i) => [
              ...(r.data?.errors ?? []),
              ...(r.isError ? [{ cluster: qs[i].cluster, status: (r.error as { status?: number }).status ?? 500, message: `${label(qs[i])}: ${r.error.message}` }] : []),
            ])
            .filter((e, i, all) => all.findIndex((x) => x.cluster === e.cluster && x.status === e.status && x.message === e.message) === i),
          resourceVersions: Object.assign({}, ...results.map((r) => r.data?.resourceVersions ?? {})),
        }
  const error = failed ? first.error : null
  return {
    ...first,
    data,
    error,
    status: pending ? "pending" : failed ? "error" : "success",
    isPending: pending,
    isLoading: results.some((r) => r.isLoading),
    isError: failed,
    isSuccess: !!data,
    isFetching: results.some((r) => r.isFetching),
    isPlaceholderData: false,
    fetchStatus: results.some((r) => r.isFetching) ? "fetching" : "idle",
    dataUpdatedAt: Math.max(...results.map((r) => r.dataUpdatedAt)),
    refetch: async () => {
      await Promise.all(results.map((r) => r.refetch()))
      return mergeLists(qs, results, label)
    },
  } as UseQueryResult<ListResult>
}

/** What a merge depends on: it is made again only when one of its lists changed. */
export const resultsKey = (results: UseQueryResult<unknown>[]) => results.map((r) => `${r.status}/${r.fetchStatus}/${r.dataUpdatedAt}/${r.errorUpdatedAt}`).join(",")

/**
 * Lists objects, and watches them while on screen; `cluster` may be a glob,
 * `namespace` several (`a|b`). Pass `null` to wait for inputs.
 */
export function useResourceList(asked: ListQuery | null) {
  const { lists: qs, held } = useResolvedLists(asked ? perNamespace(asked) : [])
  const several = qs.length > 1
  const q = several ? null : (qs[0] ?? null)
  const one = useQuery({
    queryKey: q ? queryKeys.list(q) : ["k8s", "disabled"],
    queryFn: orFromOtherWindow(() => api.list(q!)),
    enabled: !!q && !(held && q.metadataOnly),
    ...listFreshness(q),
    ...unkept(q),
  })
  const each = useQueries({ queries: several ? qs.map((x) => listOptions(x, held)) : [] })
  const key = resultsKey(each)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const merged = useMemo(() => (several ? mergeLists(qs, each) : undefined), [several, key])
  return merged ?? one
}

/** Several lists at once, each cached and watched as `useResourceList` would. */
export function useResourceLists(asked: ListQuery[]) {
  const split = asked.map(perNamespace)
  const { lists, held } = useResolvedLists(split.flat())
  let at = 0
  const parts = split.map((p) => lists.slice(at, (at += p.length)))
  const each = useQueries({ queries: lists.map((x) => listOptions(x, held)) })
  const key = resultsKey(each)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => {
    let at = 0
    return parts.map((p) => {
      const results = each.slice(at, (at += p.length))
      return p.length > 1 ? mergeLists(p, results) : results[0]
    })
  }, [JSON.stringify(parts), key])
}

/**
 * One object, watched while on screen. Starts from a list in the cache that
 * holds it, if any, unless it is asked `whole`, which a list may not have it.
 */
export function useResource(ref: ObjectRef | null) {
  return useQuery(objectOptions(useQueryClient(), ref))
}

/** Several objects, each cached and watched as `useResource` would; a ref left out asks nothing. */
export function useResources(refs: (ObjectRef | undefined)[]) {
  const qc = useQueryClient()
  return useQueries({ queries: refs.map((ref) => objectOptions(qc, ref ?? null)) })
}

function objectOptions(qc: QueryClient, ref: ObjectRef | null) {
  const cached = ref && !ref[WHOLE] ? fromCachedLists(qc, ref) : undefined
  return queryOptions({
    queryKey: ref ? queryKeys.object(ref) : ["k8s", "disabled"],
    queryFn: orFromOtherWindow(() => api.get(ref!)),
    enabled: !!ref,
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.updatedAt,
    ...watched<ClusterObject>(ref && { object: ref }),
    ...unkept(ref),
    retry: (count: number, err: Error) => (err as { status?: number }).status !== 404 && (err as { status?: number }).status !== 403 && count < 2,
  })
}

/**
 * Logs are the heaviest thing cached (up to MAX_LOG_CHARS each): kept a
 * minute after the page is left, long enough to come back and resume.
 */
const LOGS_GC_MS = 60_000

/** A container's last lines, then followed as it writes them while on screen. */
export function useLogs(ref: ObjectRef | null, container: string | undefined) {
  return useQuery({
    queryKey: ref && container ? queryKeys.logs(ref, container) : ["logs", "disabled"],
    queryFn: () => api.logs(ref!, container!).then(capLogs),
    enabled: !!ref && !!container,
    gcTime: LOGS_GC_MS,
    ...watched<string[]>(ref && container ? { logs: { ref, container } } : null),
  })
}

/** What a container wrote in its run before its last restart (`restarts`, how many it has had), which is over: read once, never followed. */
export function usePreviousLogs(ref: ObjectRef | null, container: string | undefined, restarts: number) {
  return useQuery({
    queryKey: ref && container ? queryKeys.previousLogs(ref, container, restarts) : ["logs", "disabled"],
    queryFn: () => api.logs(ref!, container!, true).then(capLogs),
    enabled: !!ref && !!container,
    staleTime: Infinity,
    gcTime: LOGS_GC_MS,
    retry: false,
  })
}

/** One container's logs from each of several pods, each cached and followed as `useLogs` would. */
export function usePodsLogs(refs: ObjectRef[], container: string | undefined) {
  return useQueries({
    queries: refs.map((ref) => ({
      queryKey: queryKeys.logs(ref, container ?? ""),
      queryFn: () => api.logs(ref, container!).then(capLogs),
      enabled: !!container,
      gcTime: LOGS_GC_MS,
      ...watched<string[]>(container ? { logs: { ref, container } } : null),
    })),
  })
}

/** Controllers settle a few seconds after a write; refresh again then, even if polling is paused. */
const SETTLE_MS = 3_500

/** Writes refresh what they affect, except what a watch already keeps current. */
const unwatched = (q: Query) => !isWatched(q)

function invalidateType(qc: QueryClient, group: string, resource: string) {
  const run = () => {
    qc.invalidateQueries({ queryKey: queryKeys.type(group, resource), predicate: unwatched })
    for (const [g, r] of DEPENDENT_TYPES[resource] ?? []) qc.invalidateQueries({ queryKey: queryKeys.type(g, r), predicate: unwatched })
  }
  run()
  setTimeout(run, SETTLE_MS)
  if (group === IDP_GROUP) qc.invalidateQueries({ queryKey: queryKeys.whoami() })
}

/** Creates and updates can touch any type (forms render several kinds), so they refresh everything. */
function invalidateAll(qc: QueryClient, objs: K8sObject[]) {
  invalidateGroups(qc, objs.map((o) => parseApiVersion(o.apiVersion).group))
}

/** `invalidateAll`, for writes to objects of these API groups. */
function invalidateGroups(qc: QueryClient, groups: string[]) {
  qc.invalidateQueries({ queryKey: queryKeys.all, predicate: unwatched })
  setTimeout(() => qc.invalidateQueries({ queryKey: queryKeys.all, predicate: unwatched }), SETTLE_MS)
  if (groups.includes(IDP_GROUP)) qc.invalidateQueries({ queryKey: queryKeys.whoami() })
}

export function useCreateResources() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ cluster, objects }: { cluster: string; objects: K8sObject[]; prune?: ObjectRef[] }) => {
      const created: K8sObject[] = []
      for (const obj of objects) created.push(await api.create(cluster, obj))
      return created
    },
    onSettled: (_d, _e, v) => invalidateAll(qc, v.objects),
  })
}

/**
 * Saves an edit made through a form: merge-patches each object with only what
 * changed, creates what the edit switches on, then deletes `prune`. Returns
 * the objects as they are after it, `unchanged` included.
 */
export function useEditResources() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ cluster, patches, creates, unchanged, prune }: { cluster: string; patches: { ref: ObjectRef; patch: Record<string, unknown> }[]; creates: K8sObject[]; unchanged: K8sObject[]; prune: ObjectRef[] }) => {
      const saved: K8sObject[] = []
      for (const p of patches) saved.push(await api.patch(p.ref, p.patch))
      for (const obj of creates) saved.push(await api.create(cluster, obj))
      for (const ref of prune) await api.remove(ref)
      return [...saved, ...unchanged]
    },
    onSettled: (_d, _e, v) => invalidateGroups(qc, [...v.creates.map((o) => parseApiVersion(o.apiVersion).group), ...v.patches.map((p) => p.ref.group), ...v.prune.map((r) => r.group)]),
  })
}

export function useUpdateResource() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ cluster, object }: { cluster: string; object: K8sObject }) => api.update(cluster, object),
    onSettled: (_d, _e, v) => invalidateAll(qc, [v.object]),
  })
}

export function usePatchResource() {
  const qc = useQueryClient()
  return useMutation({
    /** `status`: the patch is of its status, through the subresource. */
    mutationFn: ({ ref, patch, status }: { ref: ObjectRef; patch: Record<string, unknown>; status?: boolean }) => (status ? api.patchStatus(ref, patch) : api.patch(ref, patch)),
    onSettled: (_d, _e, v) => invalidateType(qc, v.ref.group, v.ref.resource),
  })
}

export function useDeleteResource() {
  const qc = useQueryClient()
  return useMutation({
    /** `reset`: the object customizes a built-in, which deleting it restores. */
    mutationFn: ({ reset: _r, ...ref }: ObjectRef & { reset?: boolean }) => api.remove(ref),
    onSuccess: (_d, { reset, ...ref }) => {
      const key = queryKeys.object(ref)
      // Resetting a customization leaves the built-in in its place: show that
      // (and keep watching), rather than forget the object.
      if (reset || isCustomized(qc.getQueryData(key))) qc.invalidateQueries({ queryKey: key, exact: true })
      else qc.removeQueries({ queryKey: key })
    },
    onSettled: (_d, _e, ref) => invalidateType(qc, ref.group, ref.resource),
  })
}

/**
 * The user's port forwards, run locally (none otherwise). They are the
 * portal's, not a cluster's, so nothing watches them: polled while any runs,
 * to follow one reconnecting.
 */
export function usePortForwards() {
  return useQuery({
    queryKey: queryKeys.portForwards(),
    queryFn: api.portForwards,
    enabled: LOCAL_MODE,
    refetchInterval: (q: Query<PortForward[], Error, PortForward[], QueryKey>) => (q.state.data?.length ? 2_000 : false),
  })
}

export function useStartPortForward() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ target, localPort }: { target: PortForwardTarget; localPort?: number }) => api.startPortForward(target, localPort),
    onSuccess: (f) => qc.setQueryData<PortForward[]>(queryKeys.portForwards(), (fs) => [...(fs ?? []), f]),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.portForwards() }),
  })
}

export function useReconnectPortForward() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.reconnectPortForward(id),
    onSuccess: (f) => qc.setQueryData<PortForward[]>(queryKeys.portForwards(), (fs) => fs?.map((o) => (o.id === f.id ? f : o))),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.portForwards() }),
  })
}

export function useStopPortForward() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.stopPortForward(id),
    onSuccess: (_d, id) => qc.setQueryData<PortForward[]>(queryKeys.portForwards(), (fs) => fs?.filter((f) => f.id !== id)),
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.portForwards() }),
  })
}
