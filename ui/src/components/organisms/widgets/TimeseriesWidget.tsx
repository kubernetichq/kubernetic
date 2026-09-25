import { useQueries } from "@tanstack/react-query"
import { Link } from "react-router"
import { promRangeOptions, useResourceList } from "@/api/hooks"
import type { TimeseriesWidget as TimeseriesWidgetSpec } from "@/api/idp"
import { useClusters } from "@/api/idpHooks"
import { useTimeRange } from "@/app/timeRange"
import { TimeseriesCard, type TimeseriesReference, type TimeseriesSeries } from "@/components/molecules/TimeseriesCard"
import { podsPattern, promString } from "@/lib/promql"
import { pathValues, quantityOf } from "@/lib/quantity"
import { paths } from "@/lib/routing"
import { renderString } from "@/lib/template"
import { stepFor } from "@/lib/timeseries"
import { useBound, useBoundQuery, useTemplateContext } from "./pageState"

const errorText = (e: unknown) =>
  (e as { status?: number } | null)?.status === 403 ? "You may not query this cluster's Prometheus (get on services/proxy)." : ((e as Error | null)?.message ?? "Prometheus didn't answer.")

/**
 * PromQL over the top bar's time range, on a cluster's Prometheus, as the
 * user: each query's series on one axis, with the references they are judged
 * by. The queries are templates, escaped for PromQL, that also read
 * `range.rate`, `range.step` and `pods` (the `pods` query's pods, as a name
 * pattern covering their workloads' past pods). A cluster without monitoring
 * set up says where to set it up.
 */
export function TimeseriesWidget({ widget }: { widget: TimeseriesWidgetSpec }) {
  const range = useTimeRange()
  const step = stepFor(range.seconds)
  const base = useTemplateContext()
  const cluster = useBound(widget.cluster).value
  const title = useBound(widget.title ?? "").value
  const description = useBound(widget.description ?? "").value

  const podsQuery = useBoundQuery(widget.pods)
  const podList = useResourceList(widget.pods && !podsQuery.missing.length ? podsQuery.value! : null)
  const pods = podsPattern(podList.data?.items ?? [])
  const waitingForPods = !!widget.pods && podList.isPending && !podsQuery.missing.length
  const noPods = !!widget.pods && !waitingForPods && !pods

  const { clusters, isPending: clustersPending } = useClusters()
  const monitored = !!clusters.find((c) => c.metadata.name === cluster)?.spec.metrics

  // Wide enough to hold a few scrapes at any step.
  const ctx = { ...base, pods, range: { rate: `${Math.max(60, 2 * step)}s`, step: `${step}s`, seconds: range.seconds } }
  const missing: string[] = []
  const queries = widget.series.map((s) => String(renderString(s.query, ctx, missing, promString)))
  const ready = monitored && !missing.length && !noPods && !waitingForPods
  const results = useQueries({ queries: queries.map((q) => promRangeOptions(cluster, ready ? q : null, range.seconds, step)) })

  const series: TimeseriesSeries[] = results.flatMap((r, i) =>
    (r.data?.result ?? [])
      .map((m) => {
        const labels = Object.entries(m.metric).map(([k, v]) => `${k}=${v}`).join(", ")
        const legend = widget.series[i].legend ? String(renderString(widget.series[i].legend!, { ...ctx, metric: m.metric }) ?? "") : ""
        const label = legend || labels || String(title || "value")
        return { key: `${i}:${label}`, label, points: m.values.map(([t, v]) => [t, Number(v)] as [number, number]).filter(([, v]) => Number.isFinite(v)) }
      })
      .sort((a, b) => a.label.localeCompare(b.label)),
  )
  const references: TimeseriesReference[] = (widget.references ?? []).flatMap((r) => {
    const value = quantityOf(pathValues(ctx, r.path))
    return value === undefined ? [] : [{ label: r.label, value }]
  })

  const end = Math.floor(Date.now() / 1000 / step) * step
  const failed = results.find((r) => r.isError)
  const note =
    !clustersPending && !monitored ? (
      <>
        No monitoring on {cluster || "this cluster"}.{" "}
        {cluster && (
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
      loading={!note && (clustersPending || waitingForPods || results.some((r) => r.isPending && r.fetchStatus !== "idle"))}
      refreshing={results.some((r) => r.isPlaceholderData)}
      error={failed ? errorText(failed.error) : undefined}
      note={note}
    />
  )
}
