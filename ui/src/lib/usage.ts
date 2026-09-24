// Usage, as `kubectl top` reads it: metrics-server's PodMetrics (the
// `metrics.k8s.io` API), summed over the pods an object runs. PodMetrics carry
// their pod's labels, so a selector picks them as it picks the pods.

import type { K8sObject } from "@/api/types"
import { parseApiVersion, selectorToString, matchesLabelSelector } from "./k8s"
import { parseQuantity } from "./quantity"

export const METRICS_GROUP = "metrics.k8s.io"
export const METRICS_VERSION = "v1beta1"

/** CPU in cores and memory in bytes, of `pods` running pods. */
export interface Usage {
  cpu: number
  memory: number
  pods: number
}

/** The virtual column paths a table fills from metrics-server: `$usage.cpu`, `$usage.memory`. */
export const USAGE_PATH = "$usage."
export const usageField = (path: string | undefined) =>
  path?.startsWith(USAGE_PATH) ? (path.slice(USAGE_PATH.length) as keyof Omit<Usage, "pods">) : undefined

/**
 * How to tell an object's pods among PodMetrics without listing pods: a Pod
 * is its own, a Service picks by its selector, and anything with a pod
 * template (Deployment, StatefulSet, DaemonSet, ReplicaSet, Job, and custom
 * workloads such as an Argo Rollout) by `spec.selector.matchLabels`.
 * Undefined when neither says: a selector with `matchExpressions`, or a
 * resource whose pods only its owner references lead back to.
 */
export function podMatcher(obj: K8sObject): ((m: K8sObject) => boolean) | undefined {
  const ns = obj.metadata.namespace
  if (!ns) return undefined
  const { group } = parseApiVersion(obj.apiVersion)
  if (group === "" && obj.kind === "Pod") return (m) => m.metadata.name === obj.metadata.name
  let selector: string | undefined
  if (group === "" && obj.kind === "Service") selector = selectorToString(obj.spec?.selector)
  else if (obj.spec?.template && obj.spec?.selector?.matchLabels && !obj.spec.selector.matchExpressions?.length) selector = selectorToString(obj.spec.selector.matchLabels)
  if (!selector) return undefined
  return (m) => matchesLabelSelector(m.metadata.labels, selector)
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

/** PodMetrics by cluster and namespace, and by cluster alone (`cluster/*`), for matching many rows against one list. */
export function indexMetrics(ms: (K8sObject & { $cluster: string })[]): Map<string, K8sObject[]> {
  const by = new Map<string, K8sObject[]>()
  const add = (k: string, m: K8sObject) => {
    const l = by.get(k)
    if (l) l.push(m)
    else by.set(k, [m])
  }
  for (const m of ms) {
    add(scopeKey(m.$cluster, m.metadata.namespace), m)
    add(scopeKey(m.$cluster, undefined), m)
  }
  return by
}

/**
 * What `obj` uses now: the sum over its running pods' PodMetrics, those
 * `pods` (a label selector) picks when given, else those `podMatcher` tells.
 * Undefined when it isn't known which pods are its; zero pods when none of
 * them run (a Deployment scaled to zero, a Service with no endpoints, a pod
 * still pending).
 */
export function usageOf(obj: K8sObject & { $cluster: string }, index: Map<string, K8sObject[]>, pods?: string): Usage | undefined {
  const match = pods?.trim() ? (m: K8sObject) => matchesLabelSelector(m.metadata.labels, pods) : podMatcher(obj)
  if (!match) return undefined
  return sumUsage((index.get(scopeKey(obj.$cluster, obj.metadata.namespace)) ?? []).filter(match))
}
