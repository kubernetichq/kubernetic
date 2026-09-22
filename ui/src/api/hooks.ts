import { useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { can, type AccessTarget } from "@/lib/access"
import { parseApiVersion } from "@/lib/k8s"
import { api } from "./client"
import { IDP_GROUP, type Verb } from "./idp"
import { DEPENDENT_TYPES, queryKeys } from "./queryKeys"
import type { K8sObject, ListQuery, ObjectRef } from "./types"

/** Lists poll to stand in for watches until the backend streams changes. */
export const WATCH_INTERVAL = 5_000

export function useWhoami() {
  return useQuery({ queryKey: queryKeys.whoami(), queryFn: api.whoami, staleTime: 60_000 })
}

export function useAccess() {
  return useWhoami().data?.access
}

/** Whether the current user may perform `verb`. False while permissions load. */
export function useCan(verb: Verb, target: AccessTarget | undefined): boolean {
  const access = useAccess()
  return !!target && can(access, verb, target)
}

export function useDiscovery(cluster: string | undefined) {
  return useQuery({
    queryKey: queryKeys.discovery(cluster ?? ""),
    queryFn: () => api.discovery(cluster!),
    enabled: !!cluster && !cluster.includes("*"),
    staleTime: 5 * 60_000,
  })
}

/** Lists objects; `cluster` may be a glob. Pass `null` to wait for inputs. */
export function useResourceList(q: ListQuery | null, opts: { watch?: boolean } = {}) {
  return useQuery({
    queryKey: q ? queryKeys.list(q) : ["k8s", "disabled"],
    queryFn: () => api.list(q!),
    enabled: !!q,
    refetchInterval: opts.watch === false ? false : WATCH_INTERVAL,
  })
}

/** Several lists at once, each cached as `useResourceList` would cache it. */
export function useResourceLists(qs: ListQuery[]) {
  return useQueries({
    queries: qs.map((q) => ({ queryKey: queryKeys.list(q), queryFn: () => api.list(q), refetchInterval: WATCH_INTERVAL })),
  })
}

export function useResource(ref: ObjectRef | null) {
  return useQuery({
    queryKey: ref ? queryKeys.object(ref) : ["k8s", "disabled"],
    queryFn: () => api.get(ref!),
    enabled: !!ref,
    refetchInterval: WATCH_INTERVAL,
    retry: (count, err) => (err as { status?: number }).status !== 404 && (err as { status?: number }).status !== 403 && count < 2,
  })
}

export function useLogs(ref: ObjectRef | null, container: string | undefined) {
  return useQuery({
    queryKey: ref && container ? queryKeys.logs(ref, container) : ["logs", "disabled"],
    queryFn: () => api.logs(ref!, container!),
    enabled: !!ref && !!container,
    refetchInterval: WATCH_INTERVAL,
  })
}

/** One container's logs from each of several pods, each cached as `useLogs` would cache it. */
export function usePodsLogs(refs: ObjectRef[], container: string | undefined) {
  return useQueries({
    queries: refs.map((ref) => ({
      queryKey: queryKeys.logs(ref, container ?? ""),
      queryFn: () => api.logs(ref, container!),
      enabled: !!container,
      refetchInterval: WATCH_INTERVAL,
    })),
  })
}

/** Controllers settle a few seconds after a write; refresh again then, even if polling is paused. */
const SETTLE_MS = 3_500

function invalidateType(qc: QueryClient, group: string, resource: string) {
  const run = () => {
    qc.invalidateQueries({ queryKey: queryKeys.type(group, resource) })
    for (const [g, r] of DEPENDENT_TYPES[resource] ?? []) qc.invalidateQueries({ queryKey: queryKeys.type(g, r) })
  }
  run()
  setTimeout(run, SETTLE_MS)
  if (group === IDP_GROUP) qc.invalidateQueries({ queryKey: queryKeys.whoami() })
}

/** Creates and updates can touch any type (forms render several kinds), so they refresh everything. */
function invalidateAll(qc: QueryClient, objs: K8sObject[]) {
  qc.invalidateQueries({ queryKey: queryKeys.all })
  setTimeout(() => qc.invalidateQueries({ queryKey: queryKeys.all }), SETTLE_MS)
  if (objs.some((o) => parseApiVersion(o.apiVersion).group === IDP_GROUP)) qc.invalidateQueries({ queryKey: queryKeys.whoami() })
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
 * Server-side applies each object in order: creates what is missing, merges
 * what exists. Then deletes `prune`, the objects the caller no longer wants.
 */
export function useApplyResources() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ cluster, objects, prune = [] }: { cluster: string; objects: K8sObject[]; prune?: ObjectRef[] }) => {
      const applied: K8sObject[] = []
      for (const obj of objects) applied.push(await api.apply(cluster, obj))
      for (const ref of prune) await api.remove(ref)
      return applied
    },
    onSettled: (_d, _e, v) => invalidateAll(qc, v.objects),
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
    mutationFn: ({ ref, patch }: { ref: ObjectRef; patch: Record<string, unknown> }) => api.patch(ref, patch),
    onSettled: (_d, _e, v) => invalidateType(qc, v.ref.group, v.ref.resource),
  })
}

export function useDeleteResource() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ref: ObjectRef) => api.remove(ref),
    onSuccess: (_d, ref) => qc.removeQueries({ queryKey: queryKeys.object(ref) }),
    onSettled: (_d, _e, ref) => invalidateType(qc, ref.group, ref.resource),
  })
}
