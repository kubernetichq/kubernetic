import type { ChartWidget, StatWidget } from "@/api/idp"
import { TimeseriesCard, type TimeseriesSeries } from "@/components/molecules/TimeseriesCard"
import { groupColors, useChartGroups } from "./ChartWidget"
import { errorText } from "./TimeseriesWidget"
import type { SeriesUnit } from "@/lib/timeseries"
import { useTrend } from "./trend"

/**
 * A stat's or a chart's `trend` full size, over the table of what it counts
 * (`/p/<page>/<widget>`, its "Over time" tab): what the card draws behind
 * it, at a chart's resolution, to hover. A chart's groups keep their colors
 * in it.
 */
export function TrendCard({ widget, height }: { widget: StatWidget | ChartWidget; height?: number }) {
  return widget.type === "chart" ? <ChartTrendCard widget={widget} height={height} /> : <StatTrendCard widget={widget} height={height} />
}

function StatTrendCard({ widget, height }: { widget: StatWidget; height?: number }) {
  const trend = widget.trend!
  const t = useTrend({ query: trend.query, cluster: trend.cluster ?? widget.query.cluster, points: 300 })
  const label = widget.title ?? widget.id
  const points = t.series.get("") ?? []
  return <Card title={label} unit={widget.unit} series={points.length ? [{ key: "", label, points }] : []} t={t} height={height} />
}

function ChartTrendCard({ widget, height }: { widget: ChartWidget; height?: number }) {
  const trend = widget.trend!
  const t = useTrend({ query: trend.query, cluster: trend.cluster ?? widget.query.cluster, legend: trend.legend, points: 300 })
  const { data, colorMode } = useChartGroups(widget)
  const colorOf = groupColors(data, colorMode)
  const series = [...t.series]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([label, points]) => ({ key: label, label, points, color: colorOf(label) }))
  return <Card title={widget.title ?? widget.id} series={series} t={t} height={height} />
}

function Card({ title, unit = "number", series, t, height }: { title: string; unit?: SeriesUnit; series: TimeseriesSeries[]; t: ReturnType<typeof useTrend>; height?: number }) {
  return (
    <TimeseriesCard
      title={`${title} over time`}
      unit={unit}
      series={series}
      start={t.start}
      end={t.end}
      step={t.step}
      loading={t.loading}
      error={t.failed ? errorText(t.failed) : undefined}
      note={t.monitored ? undefined : "No monitoring on any cluster in scope."}
      height={height}
    />
  )
}
