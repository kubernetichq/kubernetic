import { useQueries } from "@tanstack/react-query"
import { Link } from "react-router"
import { promRangeOptions, useResourceList } from "@/api/hooks"
import { hasMetrics } from "@/lib/metricsSource"
import type { TimeseriesWidget as TimeseriesWidgetSpec } from "@/api/idp"
import { useClusters } from "@/api/idpHooks"
import { useTimeRange, useTimeRangeControls } from "@/app/timeRange"
import { TimeseriesCard, type TimeseriesReference, type TimeseriesSeries } from "@/components/molecules/TimeseriesCard"
import { glob } from "@/lib/access"
import { podsPattern, promString } from "@/lib/promql"
import { pathValues, quantityOf } from "@/lib/quantity"
import { paths } from "@/lib/routing"
import { renderString } from "@/lib/template"
import { stepFor } from "@/lib/timeseries"
import { matchesWhere } from "@/lib/where"
import { useBound, useBoundQuery, useTemplateContext } from "./pageState"

export const errorText = (e: unknown) =>
  (e as { status?: number } | null)?.status === 403 ? "You may not query this cluster's Prometheus (get on services/proxy)." : ((e as Error | null)?.message ?? "Prometheus didn't answer.")

/** The clusters `cluster` matches (a name, or a pattern: `*`, the scope's every cluster) whose Prometheus can be asked. */
export function useMonitored(cluster: string, source?: string): { targets: string[]; isPending: boolean } {
  const { clusters, isPending } = useClusters()
  return { targets: clusters.filter((c) => hasMetrics(c, source) && glob(cluster, c.metadata.name)).map((c) => c.metadata.name), isPending }
}

/** What a chart asks over `seconds`, and the answers: a query per series and cluster, series first (result `i * targets.length + j`). */
function useChartResults(widget: TimeseriesWidgetSpec, seconds: number) {
  const step = stepFor(seconds)
  const base = useTemplateContext()
  const cluster = String(useBound(widget.cluster).value ?? "")

  const podsQuery = useBoundQuery(widget.pods)
  const podList = useResourceList(widget.pods && !podsQuery.missing.length ? podsQuery.value! : null)
  const pods = podsPattern(podList.data?.items ?? [])
  const waitingForPods = !!widget.pods && podList.isPending && !podsQuery.missing.length
  const noPods = !!widget.pods && !waitingForPods && !pods

  const { targets, isPending: clustersPending } = useMonitored(cluster, widget.source)

  // Wide enough to hold a few scrapes at any step.
  const ctx = { ...base, pods, range: { rate: `${Math.max(60, 2 * step)}s`, step: `${step}s`, seconds } }
  const missing: string[] = []
  const asked = widget.series.filter((s) => matchesWhere(ctx, s.when))
  const queries = asked.map((s) => String(renderString(s.query, ctx, missing, promString)))
  const ready = targets.length > 0 && !missing.length && !noPods && !waitingForPods
  const results = useQueries({
    queries: queries.flatMap((q) => targets.map((c) => promRangeOptions(c, ready ? q : null, seconds, step, widget.source))),
  })
  return { step, cluster, ctx, targets, clustersPending, waitingForPods, noPods, missing, asked, queries, ready, results }
}

/**
 * Whether any of a chart's queries has returned a series: what a
 * `hideWhenEmpty` one is shown by. The queries are the chart's own, asked
 * once. It doesn't count as showing the time range, as nothing may be shown.
 */
export function useHasSeries(widget: TimeseriesWidgetSpec): boolean {
  const { range } = useTimeRangeControls()
  return useChartResults(widget, range.seconds).results.some((r) => !!r.data?.result.length)
}

/**
 * PromQL over the top bar's time range, on a cluster's Prometheus, as the
 * user: each query's series on one axis, with the references they are judged
 * by. The queries are templates, escaped for PromQL, that also read
 * `range.rate`, `range.step` and `pods` (the `pods` query's pods, as a name
 * pattern covering their workloads' past pods). One with a `when` is asked
 * only where the context matches it. A cluster without monitoring
 * set up says where to set it up. A pattern (`*`, the scope's every cluster)
 * asks each monitored cluster it matches and sums the series of the same
 * legend: counts add up across the fleet; one cluster failing leaves the rest.
 */
export function TimeseriesWidget({ widget }: { widget: TimeseriesWidgetSpec }) {
  const range = useTimeRange()
  const { step, cluster, ctx, targets, clustersPending, waitingForPods, noPods, missing, asked, queries, ready, results } = useChartResults(widget, range.seconds)
  const title = useBound(widget.title ?? "").value
  const description = useBound(widget.description ?? "").value
  const fanOut = cluster.includes("*")
  const monitored = targets.length > 0

  const series: TimeseriesSeries[] = queries.flatMap((_, i) => {
    // Series of the same label, one a cluster, summed at each step.
    const byLabel = new Map<string, Map<number, number>>()
    for (const [j, r] of results.slice(i * targets.length, (i + 1) * targets.length).entries()) {
      for (const m of r.data?.result ?? []) {
        const labels = Object.entries(m.metric).map(([k, v]) => `${k}=${v}`).join(", ")
        const legend = asked[i].legend ? String(renderString(asked[i].legend!, { ...ctx, metric: { ...m.metric, $cluster: targets[j] } }) ?? "") : ""
        const label = legend || labels || String(title || "value")
        const sums = byLabel.get(label) ?? new Map<number, number>()
        byLabel.set(label, sums)
        for (const [t, v] of m.values) if (Number.isFinite(Number(v))) sums.set(t, (sums.get(t) ?? 0) + Number(v))
      }
    }
    return [...byLabel]
      .map(([label, sums]) => ({ key: `${i}:${label}`, label, points: [...sums].sort(([a], [b]) => a - b) }))
      .sort((a, b) => a.label.localeCompare(b.label))
  })
  const references: TimeseriesReference[] = (widget.references ?? []).flatMap((r) => {
    const value = quantityOf(pathValues(ctx, r.path))
    return value === undefined ? [] : [{ label: r.label, value }]
  })

  const named = asked.some((s) => s.legend?.includes("{{"))
  const end = Math.floor(Date.now() / 1000 / step) * step
  // Across clusters, only when none answered: the rest still say something.
  const failed = fanOut ? (results.length && results.every((r) => r.isError) ? results[0] : undefined) : results.find((r) => r.isError)
  const note =
    !clustersPending && !monitored ? (
      <>
        {fanOut ? "No monitoring on any cluster in scope." : <>No monitoring on {cluster || "this cluster"}.</>}{" "}
        {cluster && !fanOut && (
          <Link className="underline underline-offset-2" to={paths.explore(cluster)}>
            Set it up
          </Link>
        )}
      </>
    ) : missing.length ? (
      `Waiting for ${missing.join(", ")}.`
    ) : noPods ? (
      "No pods run now to read metrics of."
    ) : undefined

  return (
    <TimeseriesCard
      title={String(title || widget.id)}
      description={description ? String(description) : undefined}
      unit={widget.unit}
      series={series}
      references={references}
      start={end - range.seconds}
      end={end}
      step={step}
      height={widget.height}
      // Known before any series arrive: several queries, a legend by label (a line per pod), or references.
      legend={asked.length > 1 || named || references.length > 0}
      named={named}
      loading={!note && (clustersPending || waitingForPods || results.some((r) => r.isPending && r.fetchStatus !== "idle"))}
      refreshing={results.some((r) => r.isPlaceholderData)}
      error={failed ? errorText(failed.error) : undefined}
      note={note}
      queries={ready ? queries : undefined}
    />
  )
}
