import { useWidgetList } from "@/api/idpHooks"
import type { StatWidget as StatWidgetSpec, StatTrend as StatTrendSpec } from "@/api/idp"
import { StatCard } from "@/components/molecules/StatCard"
import { StatTrend } from "@/components/molecules/StatTrend"
import { paths } from "@/lib/routing"
import { formatQuantity, sumQuantities } from "@/lib/quantity"
import { formatShare, formatValue, type SeriesUnit } from "@/lib/timeseries"
import { slimPath, slimQuery, slimWhere } from "@/lib/slim"
import { matchesWhere } from "@/lib/where"
import { useDrillPage } from "./drill"
import { useBound, useBoundQuery, usePageState } from "./pageState"
import { shareOf, useTrend } from "./trend"

/**
 * Counts objects, or sums a quantity of theirs (`sum`). When `selectable`
 * and it has a `where`, clicking it publishes that `where` as a filter for
 * tables listing it in `filterBy`. On a Page, its title opens what it counts
 * as a table full screen (`/p/<page>/<stat>`). With a `trend`, its history
 * from Prometheus is drawn behind the number.
 */
export function StatWidget({ widget }: { widget: StatWidgetSpec }) {
  return widget.value === "share" && widget.trend ? <ShareStat widget={widget} trend={widget.trend} /> : <CountStat widget={widget} />
}

function CountStat({ widget }: { widget: StatWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const { value: where } = useBound(widget.where)
  const { widgets, setWidget } = usePageState()
  // Metadata-only when what it counts by and sums reads no more.
  const slim = slimWhere(query.where, query) && slimWhere(where, query) && (!widget.sum || slimPath(widget.sum, query))
  const list = useWidgetList(missing.length ? null : slimQuery(query, slim))
  const base = (list.data?.items ?? []).filter((o) => matchesWhere(o, query.where))
  const measure = (objs: readonly unknown[]) => (widget.sum ? sumQuantities(objs, widget.sum) : objs.length)
  const count = measure(base.filter((o) => matchesWhere(o, where)))
  const format = widget.unit ? (n: number) => formatQuantity(n, widget.unit!) : widget.sum ? (n: number) => formatValue(n, "number") : undefined
  // What an earlier answer said failed, kept while the last fetch fails (as a whole), is no longer so.
  const partial = !list.isError && list.data?.errors.length ? `${list.data.errors.length} cluster${list.data.errors.length > 1 ? "s" : ""} unreachable` : undefined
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
  const { series, start, end, step, answered } = useTrend({ query: trend.query, cluster: trend.cluster ?? queryCluster, source: trend.source })
  let points = series.get("") ?? []
  if (!points.length) {
    if (!answered || count !== 0) return null
    points = []
    for (let t = start; t <= end; t += step) points.push([t, 0])
  }
  return <StatTrend label={trend.title ?? label} points={points} start={start} end={end} step={step} style={trend.style} unit={unit} />
}

/**
 * A stat whose number is the share of the time range its trend held
 * (`value: share`): uptime, to its nines, with the mean of its series over
 * time behind it. Its title opens its chart full size, each series apart.
 */
function ShareStat({ widget, trend }: { widget: StatWidgetSpec; trend: StatTrendSpec }) {
  const t = useTrend({ query: trend.query, cluster: trend.cluster ?? widget.query.cluster, source: trend.source })
  const { points, share } = shareOf(t.raw)
  const drillPage = useDrillPage()
  const titleLink = drillPage ? { to: paths.pageTable(drillPage, widget.id), label: "Open it over time, each one apart" } : undefined
  const label = widget.title ?? widget.id
  return (
    <StatCard
      label={label}
      icon={widget.icon}
      value={share}
      format={formatShare}
      loading={t.loading}
      error={t.loading ? undefined : !t.monitored ? "No monitoring" : t.failed ? "Prometheus didn't answer" : t.answered && share === undefined ? "No data" : undefined}
      titleLink={titleLink}
      trend={points.length > 0 && <StatTrend label={label} points={points} start={t.start} end={t.end} step={t.step} style={trend.style} unit="ratio" />}
    />
  )
}
