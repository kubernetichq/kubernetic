import { WHOLE, type ListQuery, type ObjectRef } from "./types"

/**
 * Keys are prefixed by resource type so a mutation can invalidate every list
 * and object of the types it affects, in every cluster.
 */
export const queryKeys = {
  all: ["k8s"] as const,
  whoami: () => ["whoami"] as const,
  discovery: (cluster: string) => ["discovery", cluster] as const,
  clusterCandidates: () => ["setup", "clusters"] as const,
  /** Under the Clusters type, so registering or deleting one refreshes it. */
  license: () => ["k8s", "portal.kubernetic.com", "clusters", "license"] as const,
  metricsDiscovery: (cluster: string) => ["setup", "metrics", cluster] as const,
  /** By query and window, not by time: a later fetch of the same window replaces it. */
  promRange: (cluster: string, query: string, windowSec: number, stepSec: number, source = "") => ["prometheus", cluster, source, query, windowSec, stepSec] as const,
  type: (group: string, resource: string) => ["k8s", group, resource] as const,
  /** A metadata-only one is an entry apart: see `isSlimList`. */
  list: (q: ListQuery) => [...queryKeys.type(q.group, q.resource), "list", q.cluster, q.namespace ?? "", q.labelSelector ?? "", ...(q.metadataOnly ? ["metadata"] : [])] as const,
  /** A `whole` one is an entry apart, which only what asked for it reads. */
  object: (r: ObjectRef) => [...queryKeys.type(r.group, r.resource), "object", r.cluster, r.namespace ?? "", r.name, ...(r[WHOLE] ? ["whole"] : [])] as const,
  /** Under `k8s` so any write refreshes it. */
  formEdit: (form: string, r: ObjectRef) => ["k8s", "form-edit", form, r.cluster, r.group, r.resource, r.namespace ?? "", r.name] as const,
  /** The user's own port forwards, local mode only: not under `k8s`, as no write to a cluster changes them. */
  portForwards: () => ["portforwards"] as const,
  licenses: () => ["licenses"] as const,
  updates: () => ["updates"] as const,
  logs: (r: ObjectRef, container: string) => ["logs", r.cluster, r.namespace ?? "", r.name, container] as const,
}

/**
 * Whether a query is a list (`queryKeys.list`): what scans of a type's
 * queries read objects from, never an object's own entry, which may be one
 * asked for whole.
 */
export const isList = (q: { queryKey: readonly unknown[] }) => q.queryKey[3] === "list"

/**
 * Whether a list holds its objects by their metadata and cells alone
 * (`ListQuery.metadataOnly`): never what an object is read from.
 */
export const isSlimList = (q: { queryKey: readonly unknown[] }) => isList(q) && q.queryKey[7] === "metadata"

/** Types whose state a controller changes when an object of `resource` changes. */
export const DEPENDENT_TYPES: Record<string, [string, string][]> = {
  deployments: [["apps", "replicasets"], ["", "pods"], ["", "events"]],
  statefulsets: [["", "pods"], ["", "persistentvolumeclaims"], ["", "events"]],
  replicasets: [["", "pods"]],
  pods: [["apps", "deployments"], ["apps", "replicasets"], ["apps", "statefulsets"], ["", "events"]],
  namespaces: [["", "pods"], ["apps", "deployments"]],
  applications: [],
}
