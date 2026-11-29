// Usage, as `kubectl top` reads it: metrics-server's PodMetrics (the
// `metrics.k8s.io` API), summed over the pods an object runs. PodMetrics carry
// their pod's labels, so a selector picks them as it picks the pods. A Node's
// is its own NodeMetrics: the whole machine, system daemons included.

import type { K8sObject } from "@/api/types"
import { isPartial, parseApiVersion, selectorToString, matchesLabelSelector } from "./k8s"
import { parseQuantity, sumAndCount } from "./quantity"

export const METRICS_GROUP = "metrics.k8s.io"
export const METRICS_VERSION = "v1beta1"

/** CPU in cores and memory in bytes, of `pods` running pods (for a node, 1 when metrics-server reports it). */
export interface Usage {
  cpu: number
  memory: number
  pods: number
  /**
   * What the usage is a share of: a node's `allocatable` (what it can give
   * pods, as `kubectl top nodes` gives its share of), a pod's `requested`
   * (its containers' requests, when any sets one).
   */
  of?: { what: "allocatable" | "requested"; cpu?: number; memory?: number }
}

/** Whether a list is of Nodes, whose usage is NodeMetrics rather than their pods'. */
export const isNodes = (t: { group: string; resource: string }) => t.group === "" && t.resource === "nodes"

/** The virtual column paths a table fills from metrics-server: `$usage.cpu`, `$usage.memory`. */
export const USAGE_PATH = "$usage."
export const usageField = (path: string | undefined) =>
  path?.startsWith(USAGE_PATH) ? (path.slice(USAGE_PATH.length) as "cpu" | "memory") : undefined

/** What a `$usage` column's header says when its column doesn't: whose use it is, and what hovering a cell says it is a share of. */
export function usageDescription(t: { group: string; resource: string }, field: "cpu" | "memory"): string {
  const what = field === "cpu" ? "CPU" : "Memory"
  if (isNodes(t)) return `${what} the node uses now, from metrics-server (kubectl top). On hover, its share of what the node can allocate.`
  if (t.group === "" && t.resource === "pods") return `${what} the pod uses now, from metrics-server (kubectl top). On hover, its share of what its containers request.`
  return `${what} its running pods use now, together, from metrics-server (kubectl top). On hover, their share of what they request.`
}

/**
 * How to tell an object's pods among PodMetrics without listing pods: a Pod
 * is its own, a Service picks by its selector, and anything with a pod
 * template (Deployment, StatefulSet, DaemonSet, ReplicaSet, Job, and custom
 * workloads such as an Argo Rollout) by `spec.selector.matchLabels`.
 * An object that is only its metadata and cells (`isPartial`) by what those
 * say: the `Selector` its type's table prints, else a StatefulSet's pods by
 * the names it gives them (`<name>-<ordinal>`).
 * Undefined when neither says: a selector with `matchExpressions`, or a
 * resource whose pods only its owner references lead back to.
 */
export function podMatcher(obj: K8sObject): ((m: K8sObject) => boolean) | undefined {
  const ns = obj.metadata.namespace
  if (!ns) return undefined
  const { group } = parseApiVersion(obj.apiVersion)
  if (group === "" && obj.kind === "Pod") return (m) => m.metadata.name === obj.metadata.name
  if (isPartial(obj)) return partialMatcher(obj, group)
  let selector: string | undefined
  if (group === "" && obj.kind === "Service") selector = selectorToString(obj.spec?.selector)
  else if (obj.spec?.template && obj.spec?.selector?.matchLabels && !obj.spec.selector.matchExpressions?.length) selector = selectorToString(obj.spec.selector.matchLabels)
  if (!selector) return undefined
  return (m) => matchesLabelSelector(m.metadata.labels, selector)
}

/**
 * The types whose rows' pods their metadata and cells tell (`podMatcher` of
 * an `isPartial` object), by `group/resource`: a `$usage` column of theirs
 * needs no more of the object (`slimColumn`).
 */
export const USAGE_FROM_METADATA: ReadonlySet<string> = new Set([
  "/pods",
  "/nodes",
  "/services",
  "apps/deployments",
  "apps/statefulsets",
  "apps/daemonsets",
  "apps/replicasets",
  "batch/jobs",
])

/** `podMatcher` of a row that is only its metadata and cells. */
function partialMatcher(obj: K8sObject, group: string): ((m: K8sObject) => boolean) | undefined {
  // A StatefulSet's table prints no selector: its pods are named after it, an ordinal each.
  if (group === "apps" && obj.kind === "StatefulSet") {
    const name = obj.metadata.name
    return (m) => m.metadata.name.startsWith(`${name}-`) && /^\d+$/.test(m.metadata.name.slice(name.length + 1))
  }
  // As kubectl prints it: `<none>`, matchLabels' `k=v`, or set-based terms (`k in (a,b)`), which aren't told here, as matchExpressions aren't.
  const printed = (obj as K8sObject & { $cells?: Record<string, unknown> }).$cells?.Selector
  if (typeof printed !== "string" || !printed || printed === "<none>" || /[()!]|\s(in|notin)\s/.test(printed)) return undefined
  return (m) => matchesLabelSelector(m.metadata.labels, printed)
}

/** CPU and memory of one PodMetrics: its containers' usage. */
export function podUsage(m: K8sObject): Usage {
  let cpu = 0
  let memory = 0
  for (const c of (m.containers ?? []) as { usage?: { cpu?: string; memory?: string } }[]) {
    cpu += parseQuantity(c.usage?.cpu) ?? 0
    memory += parseQuantity(c.usage?.memory) ?? 0
  }
  return { cpu, memory, pods: 1 }
}

export function sumUsage(ms: K8sObject[]): Usage {
  return ms.map(podUsage).reduce((a, b) => ({ cpu: a.cpu + b.cpu, memory: a.memory + b.memory, pods: a.pods + b.pods }), { cpu: 0, memory: 0, pods: 0 })
}

const scopeKey = (cluster: string, ns: string | undefined) => `${cluster}/${ns ?? "*"}`

/** PodMetrics by cluster and namespace, and by cluster alone (`cluster/*`, where NodeMetrics are too), for matching many rows against one list. */
export function indexMetrics(ms: (K8sObject & { $cluster: string })[]): Map<string, K8sObject[]> {
  const by = new Map<string, K8sObject[]>()
  const add = (k: string, m: K8sObject) => {
    const l = by.get(k)
    if (l) l.push(m)
    else by.set(k, [m])
  }
  for (const m of ms) {
    if (m.metadata.namespace) add(scopeKey(m.$cluster, m.metadata.namespace), m)
    add(scopeKey(m.$cluster, undefined), m)
  }
  return by
}

/** What a node uses now, of what it can allocate: no usage when metrics-server doesn't report it (a node not Ready). */
function nodeUsageOf(node: K8sObject & { $cluster: string }, index: Map<string, K8sObject[]>): Usage {
  const of = { what: "allocatable" as const, cpu: parseQuantity(node.status?.allocatable?.cpu), memory: parseQuantity(node.status?.allocatable?.memory) }
  const m = (index.get(scopeKey(node.$cluster, undefined)) ?? []).find((m) => m.kind === "NodeMetrics" && m.metadata.name === node.metadata.name)
  if (!m) return { cpu: 0, memory: 0, pods: 0, of }
  return { cpu: parseQuantity(m.usage?.cpu) ?? 0, memory: parseQuantity(m.usage?.memory) ?? 0, pods: 1, of }
}

/**
 * What `pods` pods of this spec (a Pod's, or a workload's template) request:
 * each resource's sum over its containers, when any sets one.
 */
function requestsOf(podSpec: { containers?: unknown[] } | undefined, pods: number): Usage["of"] {
  const containers = podSpec?.containers?.length ?? 0
  const sum = (field: "cpu" | "memory") => {
    const r = sumAndCount([podSpec], `containers[*].resources.requests.${field}`)
    return r.unset < containers ? r.sum * pods : undefined
  }
  return { what: "requested", cpu: sum("cpu"), memory: sum("memory") }
}

/**
 * What `obj` uses now: the sum over its running pods' PodMetrics, those
 * `pods` (a label selector) picks when given, else those `podMatcher` tells.
 * Undefined when it isn't known which pods are its; zero pods when none of
 * them run (a Deployment scaled to zero, a Service with no endpoints, a pod
 * still pending). A Node's is its NodeMetrics, which `index` holds when the
 * table asked for them, of what it can allocate; a Pod's of what it
 * requests, a workload's (anything with a pod template) of what its running
 * pods request by that template.
 */
export function usageOf(obj: K8sObject & { $cluster: string }, index: Map<string, K8sObject[]>, pods?: string): Usage | undefined {
  const core = parseApiVersion(obj.apiVersion).group === ""
  if (core && obj.kind === "Node") return nodeUsageOf(obj, index)
  const match = pods?.trim() ? (m: K8sObject) => matchesLabelSelector(m.metadata.labels, pods) : podMatcher(obj)
  if (!match) return undefined
  const usage = sumUsage((index.get(scopeKey(obj.$cluster, obj.metadata.namespace)) ?? []).filter(match))
  // Pods `pods` picks are an operator's, not the object's own spec.
  if (pods?.trim()) return usage
  const of = shareOf(obj, usage)
  return of ? { ...usage, of } : usage
}

/**
 * What `usage`, of `obj`'s own pods, is a share of, read from `obj` whole: a
 * Node's what it can allocate, a Pod's what it requests, a workload's (by its
 * template) what its running pods request. None for anything else, nor for
 * an object that is only its metadata (`isPartial`): `UsageCell` asks for it
 * whole on hover.
 */
export function shareOf(obj: K8sObject, usage: Usage): Usage["of"] {
  if (isPartial(obj)) return undefined
  const core = parseApiVersion(obj.apiVersion).group === ""
  if (core && obj.kind === "Node") return { what: "allocatable", cpu: parseQuantity(obj.status?.allocatable?.cpu), memory: parseQuantity(obj.status?.allocatable?.memory) }
  if (core && obj.kind === "Pod") return requestsOf(obj.spec, 1)
  if (obj.spec?.template?.spec) return requestsOf(obj.spec.template.spec, usage.pods)
  return undefined
}
