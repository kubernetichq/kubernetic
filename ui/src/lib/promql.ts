// PromQL the UI writes, over what cAdvisor reports through the kubelet: each
// container's CPU and working-set memory, labelled with its namespace and
// pod. Values are escaped for a PromQL string and, for `=~`, for RE2.

const str = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
const re = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The alphabet of the random suffixes Kubernetes gives names (`utilrand.String`) and of `pod-template-hash`. */
const RAND = "[bcdfghjklmnpqrstvwxz2456789]"

/**
 * Every pod a workload has run, past ones too, by the names its controller
 * gives them: a Deployment's `<name>-<pod-template-hash>-<suffix>` (through
 * any of its ReplicaSets), a StatefulSet's `<name>-<ordinal>`, a CronJob's
 * `<name>-<scheduled minute>-<suffix>`, and `<name>-<suffix>` for a
 * DaemonSet, a ReplicaSet or a Job. Undefined for any other owner, whose
 * naming isn't known: its current pods are then all there is.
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
