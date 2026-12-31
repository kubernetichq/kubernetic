// PromQL the UI writes, over what cAdvisor reports through the kubelet: each
// container's CPU and working-set memory, labelled with its namespace and
// pod. Values are escaped for a PromQL string and, for `=~`, for RE2.

import type { K8sObject } from "@/api/types"

/** Escapes a value for a PromQL string literal: what a template interpolates into a query. */
export const promString = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
const str = promString
const re = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The alphabet of the random suffixes Kubernetes gives names (`utilrand.String`) and of `pod-template-hash`. */
const RAND = "[bcdfghjklmnpqrstvwxz2456789]"

/**
 * Every pod a workload has run, past ones too, by the names its controller
 * gives them: a Deployment's `<name>-<pod-template-hash>-<suffix>` (through
 * any of its ReplicaSets), a StatefulSet's `<name>-<ordinal>`, a CronJob's
 * `<name>-<scheduled minute>-<suffix>`, and `<name>-<suffix>` for a
 * DaemonSet, a ReplicaSet or a Job; any name for a Namespace's. Undefined for
 * any other owner, whose naming isn't known: its current pods are then all there is.
 */
export function workloadPods(kind: string, name: string): string | undefined {
  const n = re(name)
  switch (kind) {
    case "Deployment":
      return `${n}-${RAND}{1,10}-${RAND}{5}`
    case "StatefulSet":
      return `${n}-[0-9]+`
    case "CronJob":
      return `${n}-[0-9]+-${RAND}{5}`
    case "DaemonSet":
    case "ReplicaSet":
    case "Job":
      return `${n}-${RAND}{5}`
    case "Namespace":
      return ".+"
  }
}

/** A pod by its own name: a pattern that matches it alone. */
export const podNamed = (name: string) => re(name)

/** Containers, not the pod's sandbox (`POD`) nor the pod-level sum (`container=""`). */
const containersOf = (namespace: string, pods: string[]) =>
  `namespace="${str(namespace)}",pod=~"${str(pods.join("|"))}",container!="",container!="POD"`

/**
 * CPU in cores and memory in bytes, summed over the pods in `namespace` whose
 * names match any of `pods` (RE2 patterns: `workloadPods`, `podNamed`): what
 * `kubectl top` shows, over time.
 */
export function podUsageQueries(namespace: string, pods: string[]): { cpu: string; memory: string } {
  const sel = containersOf(namespace, pods)
  return {
    cpu: `sum(rate(container_cpu_usage_seconds_total{${sel}}[5m]))`,
    memory: `sum(container_memory_working_set_bytes{${sel}})`,
  }
}

/**
 * An RE2 alternation matching `pods` and every other pod their workloads ran:
 * each pod stands for its controller's pods by name (`workloadPods`), a
 * ReplicaSet's for its Deployment's when it has a `pod-template-hash`. A pod
 * without a known controller matches by its own name. Empty for no pods.
 */
export function podsPattern(pods: K8sObject[]): string {
  const out = new Set<string>()
  for (const p of pods) {
    const ref = p.metadata.ownerReferences?.find((r) => r.controller) ?? p.metadata.ownerReferences?.[0]
    // An Argo Rollout names its ReplicaSets as a Deployment does, under a label of its own.
    const hash = p.metadata.labels?.["pod-template-hash"] ?? p.metadata.labels?.["rollouts-pod-template-hash"]
    let pattern: string | undefined
    if (ref?.kind === "ReplicaSet" && hash && ref.name.endsWith(`-${hash}`)) pattern = workloadPods("Deployment", ref.name.slice(0, -hash.length - 1))
    else if (ref) pattern = workloadPods(ref.kind, ref.name)
    out.add(pattern ?? podNamed(p.metadata.name))
  }
  return [...out].sort().join("|")
}
