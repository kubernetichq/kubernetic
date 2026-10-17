import type { K8sObject } from "@/api/types"
import { UsageBadge, type UsageFigure, type UsageRow } from "@/components/molecules/UsageSummary"
import { parseQuantity, sumAndCount } from "@/lib/quantity"
import { podUsage } from "@/lib/usage"
import { usePodMetricsOf } from "./usePodMetrics"
import type { PodGroup } from "./usePodSets"
import { useUsageHistory } from "./useUsageHistory"

const keyOf = (o: { $cluster?: string; metadata: { namespace?: string; name: string } }) => `${o.$cluster}/${o.metadata.namespace ?? ""}/${o.metadata.name}`

/** Requests and limits of `pods`' containers: a limit only when every container sets one. */
function figure(pods: K8sObject[], field: "cpu" | "memory", used: number): UsageFigure {
  const req = sumAndCount(pods, `spec.containers[*].resources.requests.${field}`)
  const lim = sumAndCount(pods, `spec.containers[*].resources.limits.${field}`)
  const containers = pods.reduce((n, p) => n + (p.spec?.containers?.length ?? 0), 0)
  return { used, requested: req.unset < containers ? req.sum : undefined, limit: lim.unset === 0 && containers > 0 ? lim.sum : undefined }
}

/**
 * What an object's pods use now, from metrics-server: the pods `usePodSets`
 * finds for it (a workload's, a Service's, an operator resource's by owner),
 * or, for a pod, its containers. `sets` are those pods, by workload. Only running pods report usage; requests
 * and limits are theirs too, so the two compare. Behind each figure, the
 * last hour from the cluster's Prometheus, when it has monitoring set up.
 * Shown beside the object's name, the details on hover; nothing when there's nothing to show.
 * `perPod` false leaves out a row per pod, where the screen's Pods table has them (a Namespace's).
 */
export function PodUsage({ sets, pod, perPod = true }: { sets: PodGroup[]; pod?: boolean; perPod?: boolean }) {
  const pods = sets.flatMap((g) => g.pods)
  const metrics = usePodMetricsOf(pods)
  const history = useUsageHistory(sets)
  const reported = new Map<string, K8sObject>()
  for (const ms of metrics.index.values()) for (const m of ms) reported.set(keyOf(m as K8sObject & { $cluster?: string }), m)
  const running = pods.filter((p) => reported.has(keyOf(p)))
  const used = running.map((p) => podUsage(reported.get(keyOf(p))!))
  const total = used.reduce((a, b) => ({ cpu: a.cpu + b.cpu, memory: a.memory + b.memory }), { cpu: 0, memory: 0 })

  const note =
    metrics.note ?? [...metrics.unavailable.values()][0] ?? (!running.length ? (pods.length ? "None of its pods is running, so none reports usage." : "No pods.") : undefined)

  const rows: UsageRow[] = pod
    ? ((reported.get(keyOf(pods[0]))?.containers ?? []) as { name: string; usage?: { cpu?: string; memory?: string } }[]).map((c) => ({
        key: c.name,
        name: c.name,
        cpu: parseQuantity(c.usage?.cpu),
        memory: parseQuantity(c.usage?.memory),
      }))
    : perPod
      ? running.map((p, i) => ({ key: keyOf(p), name: p.metadata.name, cpu: used[i].cpu, memory: used[i].memory }))
      : []

  return (
    <UsageBadge
      loading={metrics.loading && !running.length}
      note={note}
      cpu={running.length ? { ...figure(running, "cpu", total.cpu), history: history.cpu, historyLoading: history.loading } : undefined}
      memory={running.length ? { ...figure(running, "memory", total.memory), history: history.memory, historyLoading: history.loading } : undefined}
      rows={rows}
      rowLabel={pod ? "Container" : "Pod"}
    />
  )
}
