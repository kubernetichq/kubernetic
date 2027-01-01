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
  sealingControllers: (cluster: string) => ["setup", "sealing", cluster] as const,
  /** By query and window, not by time: a later fetch of the same window replaces it. */
  promRange: (cluster: string, query: string, windowSec: number, stepSec: number, source = "") => ["prometheus", cluster, source, query, windowSec, stepSec] as const,
  type: (group: string, resource: string) => ["k8s", group, resource] as const,
  /** A metadata-only one is an entry apart: see `isSlimList`. */
  list: (q: ListQuery) => [...queryKeys.type(q.group, q.resource), "list", q.cluster, q.namespace ?? "", q.labelSelector ?? "", ...(q.metadataOnly ? ["metadata"] : []), ...(q.named ? [`name=${q.named}`] : [])] as const,
  /** A `whole` one is an entry apart, which only what asked for it reads. */
  object: (r: ObjectRef) => [...queryKeys.type(r.group, r.resource), "object", r.cluster, r.namespace ?? "", r.name, ...(r[WHOLE] ? ["whole"] : [])] as const,
  /** Under `k8s` so any write refreshes it. */
  formEdit: (form: string, r: ObjectRef) => ["k8s", "form-edit", form, r.cluster, r.group, r.resource, r.namespace ?? "", r.name] as const,
  /** The user's own port forwards, local mode only: not under `k8s`, as no write to a cluster changes them. */
  portForwards: () => ["portforwards"] as const,
  licenses: () => ["licenses"] as const,
  updates: () => ["updates"] as const,
  logs: (r: ObjectRef, container: string) => ["logs", r.cluster, r.namespace ?? "", r.name, container] as const,
  /** Of the run that ended with the container's restart number `restarts`: another restart, another log. */
  previousLogs: (r: ObjectRef, container: string, restarts: number) => ["logs", r.cluster, r.namespace ?? "", r.name, container, "previous", restarts] as const,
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

/** A cluster's types change only when a CRD comes or goes. */
export const DISCOVERY_STALE_MS = 5 * 60_000

/** How long an answer of Prometheus' over time is good for: a new point comes every step. */
export const promStaleMs = (stepSec: number) => Math.max(stepSec, 30) * 1000

/** OLM's packages, from its aggregated API. */
export const PACKAGES_GROUP = "packages.operators.coreos.com"

/**
 * Lists that can't be watched: the API server answers 405. metrics-server's
 * (`metrics.k8s.io`, `kubectl top`), and OLM's packages, which change only as
 * a catalog does, so they are kept a while rather than polled.
 */
export const UNWATCHABLE_GROUPS = new Set(["metrics.k8s.io", PACKAGES_GROUP])
export const PACKAGES_STALE_MS = 5 * 60_000

/**
 * Whether the app's windows may copy a query's data from each other
 * (`./windowCache`): lists and objects, which a watch then keeps current, and
 * a cluster's types and Prometheus' answers, while they are recent.
 * Never an object asked for whole (its key ends with that) nor a form's edit,
 * the two that may hold a Secret's values.
 */
export function isShareable(key: readonly unknown[]): boolean {
  if (sharedWhileFreshMs(key) !== undefined) return true
  if (key[0] !== "k8s" || key[1] === "form-edit" || UNWATCHABLE_GROUPS.has(String(key[1]))) return false
  return key[3] === "list" || (key[3] === "object" && key.length === OBJECT_KEY_LENGTH)
}

/** For what is shared but not watched, how recent it has to be: as recent as a window would keep its own. */
export function sharedWhileFreshMs(key: readonly unknown[]): number | undefined {
  if (key[0] === "discovery") return DISCOVERY_STALE_MS
  if (key[0] === "prometheus") return promStaleMs(Number(key[5]))
  return undefined
}

const OBJECT_KEY_LENGTH = queryKeys.object({ cluster: "", group: "", version: "", resource: "", name: "" }).length

/** Types whose state a controller changes when an object of `resource` changes. */
export const DEPENDENT_TYPES: Record<string, [string, string][]> = {
  deployments: [["apps", "replicasets"], ["", "pods"], ["", "events"]],
  statefulsets: [["", "pods"], ["", "persistentvolumeclaims"], ["", "events"]],
  replicasets: [["", "pods"]],
  pods: [["apps", "deployments"], ["apps", "replicasets"], ["apps", "statefulsets"], ["", "events"]],
  namespaces: [["", "pods"], ["apps", "deployments"]],
  applications: [],
}
