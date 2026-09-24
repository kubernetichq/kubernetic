import { useQueries } from "@tanstack/react-query"
import { api } from "@/api/client"
import { useClusters } from "@/api/idpHooks"
import { queryKeys } from "@/api/queryKeys"
import type { PromMatrix } from "@/api/types"
import { podNamed, podUsageQueries, workloadPods } from "@/lib/promql"
import type { PodGroup } from "./usePodSets"

/** The last hour, a bar a minute. */
export const HISTORY_WINDOW_SEC = 3600
export const HISTORY_STEP_SEC = 60

export interface UsageHistory {
  /** One value per step, oldest first; undefined where no pod reported. Undefined: no history to show. */
  cpu?: (number | undefined)[]
  memory?: (number | undefined)[]
}

/** Adds series step by step, onto `HISTORY_WINDOW_SEC / HISTORY_STEP_SEC` slots ending at the latest step any answered. */
function sumSeries(answers: (PromMatrix | undefined)[]): (number | undefined)[] | undefined {
  const end = Math.max(...answers.flatMap((a) => a?.result.flatMap((s) => s.values.map(([t]) => t)) ?? []))
  if (!Number.isFinite(end)) return undefined
  const slots = HISTORY_WINDOW_SEC / HISTORY_STEP_SEC + 1
  const out: (number | undefined)[] = Array(slots).fill(undefined)
  let any = false
  for (const a of answers) {
    for (const s of a?.result ?? []) {
      for (const [t, v] of s.values) {
        const i = slots - 1 - Math.round((end - t) / HISTORY_STEP_SEC)
        const n = Number(v)
        if (i < 0 || i >= slots || !Number.isFinite(n)) continue
        out[i] = (out[i] ?? 0) + n
        any = true
      }
    }
  }
  return any ? out : undefined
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
  const monitored = new Set(clusters.filter((c) => c.spec.metrics).map((c) => c.metadata.name))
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
      queryFn: () => {
        // Minute-aligned, so every card's bars line up and a refetch shifts them by one.
        const e = Math.floor(Date.now() / 1000 / HISTORY_STEP_SEC) * HISTORY_STEP_SEC
        return api.queryRange(a.cluster, { query: a.query, start: e - HISTORY_WINDOW_SEC, end: e, step: HISTORY_STEP_SEC })
      },
      // A new bar a minute; the history before it doesn't change.
      staleTime: HISTORY_STEP_SEC * 1000,
      refetchInterval: HISTORY_STEP_SEC * 1000,
      retry: false,
    })),
  })
  const of = (field: "cpu" | "memory") => sumSeries(results.filter((_, i) => asks[i].field === field).map((r) => r.data))
  return asks.length ? { cpu: of("cpu"), memory: of("memory") } : {}
}
