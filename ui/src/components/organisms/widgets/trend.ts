import { useQueries, useQueryClient } from "@tanstack/react-query"
import { promRangeOptions } from "@/api/hooks"
import type { PromMatrix } from "@/api/types"
import { useClusters } from "@/api/idpHooks"
import { useTimeRange } from "@/app/timeRange"
import { glob } from "@/lib/access"
import type { ChartQuery } from "@/components/molecules/MetricsTitle"
import { hasMetrics } from "@/lib/metricsSource"
import { promString } from "@/lib/promql"
import { renderString } from "@/lib/template"
import { stepFor } from "@/lib/timeseries"
import { useBound, useTemplateContext } from "./pageState"

/** How many steps a card's trend holds: a few dozen. */
const CARD_POINTS = 40

/**
 * A card's history behind it (a stat's or a chart's `trend`): its PromQL
 * over the top bar's time range, a few dozen steps, from each monitored
 * cluster `cluster` matches (`*` every one; those without monitoring are
 * left out). Series are summed by their `legend` (templated with `metric`,
 * whose `$cluster` is the cluster that answered), across clusters too:
 * without one, everything into one series, `""`.
 */
export function useTrend({ query, cluster: clusterTemplate, source, legend, points = CARD_POINTS }: { query: string; cluster: string; source?: string; legend?: string; points?: number }) {
  const range = useTimeRange()
  // A card holds a few dozen steps (the default), a chart hundreds.
  const step = stepFor(range.seconds, points)
  const base = useTemplateContext()
  const cluster = String(useBound(clusterTemplate).value ?? "")
  const { clusters, isPending: clustersPending } = useClusters()
  const queryClient = useQueryClient()
  const targets = clusters.filter((c) => hasMetrics(c, source) && glob(cluster, c.metadata.name)).map((c) => c.metadata.name)
  const missing: string[] = []
  const at = (s: number) => ({ ...base, range: { rate: `${Math.max(60, 2 * s)}s`, step: `${s}s`, seconds: range.seconds } })
  const ctx = at(step)
  const promql = String(renderString(query, ctx, missing, promString))
  // Finer than a card's (the trend full size), it starts from what the card behind it has cached, at the card's
  // steps (the Page showed it), until its own arrive: never a skeleton for what was just on screen.
  const cardStep = stepFor(range.seconds, CARD_POINTS)
  const cardPromql = cardStep !== step && !missing.length ? String(renderString(query, at(cardStep), [], promString)) : undefined
  const results = useQueries({
    queries: targets.map((c) => {
      const options = promRangeOptions(c, missing.length ? null : promql, range.seconds, step, source)
      if (!cardPromql) return options
      const cardKey = promRangeOptions(c, cardPromql, range.seconds, cardStep, source).queryKey
      return { ...options, placeholderData: (prev: PromMatrix | undefined) => prev ?? queryClient.getQueryData<PromMatrix>(cardKey) }
    }),
  })

  const sums = new Map<string, Map<number, number>>()
  // Each series as it came, every cluster's: what a share is averaged over.
  const raw: [number, number][][] = []
  for (const [i, r] of results.entries()) {
    for (const m of r.data?.result ?? []) {
      raw.push(m.values.map(([t, v]) => [t, Number(v)] as [number, number]).filter(([, v]) => Number.isFinite(v)))
      const label = legend ? String(renderString(legend, { ...ctx, metric: { ...m.metric, $cluster: targets[i] } }) ?? "") : ""
      const series = sums.get(label) ?? new Map<number, number>()
      sums.set(label, series)
      for (const [t, v] of m.values) if (Number.isFinite(Number(v))) series.set(t, (series.get(t) ?? 0) + Number(v))
    }
  }
  const series = new Map([...sums].map(([label, s]) => [label, [...s].sort(([a], [b]) => a - b)] as const))
  const end = Math.floor(Date.now() / 1000 / step) * step
  const answered = targets.length > 0 && !missing.length && results.every((r) => r.isSuccess && !r.isPlaceholderData)
  const loading = clustersPending || results.some((r) => r.isPending && r.fetchStatus !== "idle")
  const failed = results.length > 0 && results.every((r) => r.isError) ? results[0].error : undefined
  // What was asked, for the chart's title to say: nothing while a template still waits, or with nowhere to ask.
  const queries: ChartQuery[] = missing.length || !targets.length ? [] : [{ query: promql, legend }]
  return { series, raw, start: end - range.seconds, end, step, answered, loading, failed, monitored: targets.length > 0, queries }
}

/**
 * Series that are each a share at each step (a database up, 0–1), as one:
 * their mean at each step, and their share over the whole range, every
 * series' every step alike (database-time). Undefined with no samples.
 */
export function shareOf(raw: [number, number][][]): { points: [number, number][]; share?: number } {
  const at = new Map<number, { sum: number; n: number }>()
  let sum = 0
  let n = 0
  for (const series of raw) {
    for (const [t, v] of series) {
      const s = at.get(t) ?? { sum: 0, n: 0 }
      s.sum += v
      s.n++
      at.set(t, s)
      sum += v
      n++
    }
  }
  const points = [...at].sort(([a], [b]) => a - b).map(([t, s]) => [t, s.sum / s.n] as [number, number])
  return { points, share: n ? sum / n : undefined }
}
