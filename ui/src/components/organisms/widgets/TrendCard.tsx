import type { ChartWidget, StatWidget } from "@/api/idp"
import { TimeseriesCard, type TimeseriesSeries } from "@/components/molecules/TimeseriesCard"
import { groupColors, useChartGroups } from "./ChartWidget"
import { errorText } from "./TimeseriesWidget"
import type { SeriesUnit } from "@/lib/timeseries"
import { useTrend } from "./trend"

/** A slim trend's plot: a strip over the table, which keeps the rest of the screen. */
const SLIM_HEIGHT = 96

interface Size {
  /** Of the plot. */
  height?: number
  /**
   * A short card over the table of what it counts (`/p/<page>/<widget>`),
   * switching between its chart and its values as any chart card does, and
   * not there at all when there is nothing to draw. Otherwise it is the
   * screen alone (a stat about time, `value: share`), with no card, saying
   * why it is empty.
   */
  slim?: boolean
}

/**
 * A stat's or a chart's `trend` at a chart's resolution, to hover: what the
 * card draws behind it. A chart's groups keep their colors in it.
 */
export function TrendCard({ widget, height, slim }: { widget: StatWidget | ChartWidget } & Size) {
  const size = { height: slim ? SLIM_HEIGHT : height, slim }
  return widget.type === "chart" ? <ChartTrendCard widget={widget} {...size} /> : <StatTrendCard widget={widget} {...size} />
}

function StatTrendCard({ widget, ...size }: { widget: StatWidget } & Size) {
  const trend = widget.trend!
  // One series each its `legend` names, else the stat's own.
  const t = useTrend({ query: trend.query, cluster: trend.cluster ?? widget.query.cluster, source: trend.source, legend: trend.legend, points: 300 })
  const label = widget.title ?? widget.id
  const series = [...t.series]
    .filter(([, points]) => points.length)
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([key, points]) => ({ key, label: key || label, points }))
  return <Card title={trend.title ?? `${label} over time`} unit={(trend.legend && trend.seriesUnit) || widget.unit} series={series} t={t} legend={!!trend.legend} {...size} />
}

function ChartTrendCard({ widget, ...size }: { widget: ChartWidget } & Size) {
  const trend = widget.trend!
  const t = useTrend({ query: trend.query, cluster: trend.cluster ?? widget.query.cluster, source: trend.source, legend: trend.legend, points: 300 })
  const { data, colorMode } = useChartGroups(widget)
  const colorOf = groupColors(data, colorMode)
  const series = [...t.series]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([label, points]) => ({ key: label, label, points, color: colorOf(label) }))
  return <Card title={`${widget.title ?? widget.id} over time`} series={series} t={t} legend={!!trend.legend} {...size} />
}

function Card({
  title,
  unit = "number",
  series,
  t,
  legend,
  height,
  slim,
}: { title: string; unit?: SeriesUnit; series: TimeseriesSeries[]; t: ReturnType<typeof useTrend>; legend?: boolean } & Size) {
  // Over a table, it is there only for what it draws: no monitoring in scope (run locally, the hub's Prometheus isn't
  // there), no points, or a failure leave the table alone. While it loads its room is kept, so the table doesn't move
  // when it arrives.
  if (slim && !t.loading && (!t.monitored || t.failed || !series.some((s) => s.points.length))) return null
  return (
    <TimeseriesCard
      title={title}
      unit={unit}
      series={series}
      start={t.start}
      end={t.end}
      step={t.step}
      loading={t.loading}
      error={t.failed ? errorText(t.failed) : undefined}
      note={t.monitored ? undefined : "No monitoring on any cluster in scope."}
      height={height}
      // Its legend's row held from the start, so the card doesn't grow (and the table under it shrink) as the series arrive.
      legend={legend}
      named={legend}
      queries={t.queries}
      bare={!slim}
    />
  )
}
