import { useQueries } from "@tanstack/react-query"
import { api } from "@/api/client"
import { useClusters } from "@/api/idpHooks"
import { queryKeys } from "@/api/queryKeys"
import type { PromMatrix } from "@/api/types"
import { orFromOtherWindow } from "@/api/windowCache"
import type { UsageTrend } from "@/components/molecules/UsageSummary"
import { hasMetrics } from "@/lib/metricsSource"
import { podNamed, podUsageQueries, workloadPods } from "@/lib/promql"
import type { PodGroup } from "./usePodSets"

/** The last hour, a point a minute. */
export const HISTORY_WINDOW_SEC = 3600
export const HISTORY_STEP_SEC = 60

export interface UsageHistory {
  /** A point per step some pod reported at. Undefined: no history to show. */
  cpu?: UsageTrend
  memory?: UsageTrend
  /** Asked and not answered yet: a trend may be coming. */
  loading?: boolean
}

/** Adds series step by step, over the `HISTORY_WINDOW_SEC` ending at the latest step any answered. */
function sumSeries(answers: (PromMatrix | undefined)[]): UsageTrend | undefined {
  const sums = new Map<number, number>()
  for (const a of answers) {
    for (const s of a?.result ?? []) {
      for (const [t, v] of s.values) if (Number.isFinite(Number(v))) sums.set(t, (sums.get(t) ?? 0) + Number(v))
    }
  }
  if (!sums.size) return undefined
  const end = Math.max(...sums.keys())
  const start = end - HISTORY_WINDOW_SEC
  const points = [...sums].filter(([t]) => t >= start).sort(([a], [b]) => a - b)
  return { points, start, end, step: HISTORY_STEP_SEC }
}

/**
 * What an object's pods used over the last hour, from the Prometheus each
 * of their clusters has set up (`Cluster.spec.metrics`), as the user: a
 * range query per cluster and namespace, summed. Each workload's pods are
 * matched by the names its controller gives them (`workloadPods`), so pods a
 * rollout replaced still count; pods of any other owner by their names now.
 * Clusters without monitoring add nothing; with none, nothing is asked.
 */
export function useUsageHistory(groups: PodGroup[]): UsageHistory {
  const { clusters } = useClusters()
  const monitored = new Set(clusters.filter((c) => hasMetrics(c)).map((c) => c.metadata.name))
  const scopes = new Map<string, { cluster: string; namespace: string; pods: Set<string> }>()
  for (const g of groups) {
    for (const p of g.pods) {
      const ns = p.metadata.namespace
      if (!ns || !monitored.has(p.$cluster)) continue
      const k = `${p.$cluster}/${ns}`
      const s = scopes.get(k) ?? { cluster: p.$cluster, namespace: ns, pods: new Set() }
      s.pods.add((g.kind === "Pod" ? undefined : workloadPods(g.kind, g.name)) ?? podNamed(p.metadata.name))
      scopes.set(k, s)
    }
  }
  const asks = [...scopes.values()].flatMap((s) => {
    const q = podUsageQueries(s.namespace, [...s.pods].sort())
    return (["cpu", "memory"] as const).map((field) => ({ field, cluster: s.cluster, query: q[field] }))
  })
  const results = useQueries({
    queries: asks.map((a) => ({
      queryKey: queryKeys.promRange(a.cluster, a.query, HISTORY_WINDOW_SEC, HISTORY_STEP_SEC),
      queryFn: orFromOtherWindow(() => {
        // Minute-aligned, so every card's trend lines up and a refetch shifts it by one.
        const e = Math.floor(Date.now() / 1000 / HISTORY_STEP_SEC) * HISTORY_STEP_SEC
        return api.queryRange(a.cluster, { query: a.query, start: e - HISTORY_WINDOW_SEC, end: e, step: HISTORY_STEP_SEC })
      }),
      // A new point a minute; the history before it doesn't change.
      staleTime: HISTORY_STEP_SEC * 1000,
      refetchInterval: HISTORY_STEP_SEC * 1000,
      retry: false,
    })),
  })
  const of = (field: "cpu" | "memory") => sumSeries(results.filter((_, i) => asks[i].field === field).map((r) => r.data))
  return asks.length ? { cpu: of("cpu"), memory: of("memory"), loading: results.some((r) => r.isPending) } : {}
}
