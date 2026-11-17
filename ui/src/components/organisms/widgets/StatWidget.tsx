import { glob } from "@/lib/access"
import { useQueries } from "@tanstack/react-query"
import { promRangeOptions, useResourceList } from "@/api/hooks"
import type { StatWidget as StatWidgetSpec, StatTrend as StatTrendSpec } from "@/api/idp"
import { useClusters } from "@/api/idpHooks"
import { useTimeRange } from "@/app/timeRange"
import { StatCard } from "@/components/molecules/StatCard"
import { StatTrend } from "@/components/molecules/StatTrend"
import { promString } from "@/lib/promql"
import { paths } from "@/lib/routing"
import { formatQuantity, sumQuantities } from "@/lib/quantity"
import { renderString } from "@/lib/template"
import { formatValue, stepFor, type SeriesUnit } from "@/lib/timeseries"
import { matchesWhere } from "@/lib/where"
import { useDrillPage } from "./drill"
import { useBound, useBoundQuery, usePageState, useTemplateContext } from "./pageState"

/**
 * Counts objects, or sums a quantity of theirs (`sum`). When `selectable`
 * and it has a `where`, clicking it publishes that `where` as a filter for
 * tables listing it in `filterBy`. On a Page, its title opens what it counts
 * as a table full screen (`/p/<page>/<stat>`). With a `trend`, its history
 * from Prometheus is drawn behind the number.
 */
export function StatWidget({ widget }: { widget: StatWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const { value: where } = useBound(widget.where)
  const { widgets, setWidget } = usePageState()
  const list = useResourceList(missing.length ? null : query)
  const base = (list.data?.items ?? []).filter((o) => matchesWhere(o, query.where))
  const measure = (objs: readonly unknown[]) => (widget.sum ? sumQuantities(objs, widget.sum) : objs.length)
  const count = measure(base.filter((o) => matchesWhere(o, where)))
  const format = widget.unit ? (n: number) => formatQuantity(n, widget.unit!) : widget.sum ? (n: number) => formatValue(n, "number") : undefined
  const partial = list.data?.errors.length ? `${list.data.errors.length} cluster${list.data.errors.length > 1 ? "s" : ""} unreachable` : undefined
  const label = widget.title ?? widget.id
  const clickable = !!widget.selectable && !!where?.length
  const selected = clickable && !!widgets[widget.id]?.filter
  // On a Page, the title opens the table of what it counts, filtered as it counts.
  const drillPage = useDrillPage()
  const titleLink = drillPage ? { to: paths.pageTable(drillPage, widget.id), label: "Open what it counts as a table" } : undefined
  return (
    <StatCard
      label={label}
      icon={widget.icon}
      value={count}
      total={widget.showTotal ? measure(base) : undefined}
      format={format}
      meter={widget.meter}
      intent={count > 0 && widget.intentWhenNonZero ? widget.intentWhenNonZero : "neutral"}
      loading={list.isPending && !missing.length}
      error={list.isError ? ((list.error as { status?: number }).status === 403 ? "No access" : "Failed to load") : missing.length ? "Waiting for input" : undefined}
      hint={partial}
      selected={selected}
      titleLink={titleLink}
      onClick={clickable ? () => setWidget(widget.id, selected ? { value: undefined, filter: undefined } : { value: true, filter: { label, where: where! } }) : undefined}
      trend={widget.trend && <Trend trend={widget.trend} label={label} cluster={widget.query.cluster} count={list.isSuccess && !missing.length ? count : undefined} unit={widget.unit} />}
    />
  )
}

/**
 * The stat's history: its PromQL over the top bar's time range (which it
 * offers while shown), from one cluster's Prometheus or, for `*`, every
 * monitored cluster's, summed into one series. Nothing while none answers.
 *
 * Prometheus answers a count of nothing (`sum` over no series) with no
 * series at all, the same as a metric it doesn't collect. `count`, what the
 * stat counts now, tells them apart: none matching draws a flat 0 when the
 * stat counts none too; otherwise the metric isn't there and nothing is
 * drawn.
 */
function Trend({ trend, label, cluster: queryCluster, count, unit }: { trend: StatTrendSpec; label: string; cluster: string; count?: number; unit?: SeriesUnit }) {
  const range = useTimeRange()
  // A tile holds a few dozen steps, not a chart's hundreds.
  const step = stepFor(range.seconds, 40)
  const base = useTemplateContext()
  const cluster = String(useBound(trend.cluster ?? queryCluster).value ?? "")
  const { clusters } = useClusters()
  const monitored = clusters.filter((c) => c.spec.metrics).map((c) => c.metadata.name)
  const targets = monitored.filter((c) => glob(cluster, c))
  const missing: string[] = []
  const query = String(renderString(trend.query, { ...base, range: { rate: `${Math.max(60, 2 * step)}s`, step: `${step}s`, seconds: range.seconds } }, missing, promString))
  const results = useQueries({ queries: targets.map((c) => promRangeOptions(c, missing.length ? null : query, range.seconds, step)) })

  const sums = new Map<number, number>()
  for (const r of results) {
    for (const m of r.data?.result ?? []) {
      for (const [t, v] of m.values) if (Number.isFinite(Number(v))) sums.set(t, (sums.get(t) ?? 0) + Number(v))
    }
  }
  const end = Math.floor(Date.now() / 1000 / step) * step
  const start = end - range.seconds
  let points = [...sums].sort(([a], [b]) => a - b)
  if (!points.length) {
    const answered = targets.length > 0 && !missing.length && results.every((r) => r.isSuccess && !r.isPlaceholderData)
    if (!answered || count !== 0) return null
    points = []
    for (let t = start; t <= end; t += step) points.push([t, 0])
  }
  return <StatTrend label={label} points={points} start={start} end={end} step={step} style={trend.style} unit={unit} />
}
