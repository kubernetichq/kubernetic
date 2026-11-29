import type { ChartWidget, StatWidget } from "@/api/idp"
import { TimeseriesCard, type TimeseriesSeries } from "@/components/molecules/TimeseriesCard"
import { groupColors, useChartGroups } from "./ChartWidget"
import { errorText } from "./TimeseriesWidget"
import type { SeriesUnit } from "@/lib/timeseries"
import { useTrend } from "./trend"

/**
 * A stat's or a chart's `trend` full size, over the table of what it counts
 * (`/p/<page>/<widget>?view=chart`, in its place): what the card draws
 * behind it, at a chart's resolution, to hover. A chart's groups keep their
 * colors in it. `onTable` makes its "Table" lead back to the table. It has
 * no card: the screen is the card, as it is for the table it switches with.
 */
export function TrendCard({ widget, height, onTable }: { widget: StatWidget | ChartWidget; height?: number; onTable?: () => void }) {
  return widget.type === "chart" ? <ChartTrendCard widget={widget} height={height} onTable={onTable} /> : <StatTrendCard widget={widget} height={height} onTable={onTable} />
}

function StatTrendCard({ widget, height, onTable }: { widget: StatWidget; height?: number; onTable?: () => void }) {
  const trend = widget.trend!
  // One series each its `legend` names, else the stat's own.
  const t = useTrend({ query: trend.query, cluster: trend.cluster ?? widget.query.cluster, source: trend.source, legend: trend.legend, points: 300 })
  const label = widget.title ?? widget.id
  const series = [...t.series]
    .filter(([, points]) => points.length)
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([key, points]) => ({ key, label: key || label, points }))
  return <Card title={label} unit={(trend.legend && trend.seriesUnit) || widget.unit} series={series} t={t} height={height} onTable={onTable} />
}

function ChartTrendCard({ widget, height, onTable }: { widget: ChartWidget; height?: number; onTable?: () => void }) {
  const trend = widget.trend!
  const t = useTrend({ query: trend.query, cluster: trend.cluster ?? widget.query.cluster, source: trend.source, legend: trend.legend, points: 300 })
  const { data, colorMode } = useChartGroups(widget)
  const colorOf = groupColors(data, colorMode)
  const series = [...t.series]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([label, points]) => ({ key: label, label, points, color: colorOf(label) }))
  return <Card title={widget.title ?? widget.id} series={series} t={t} height={height} onTable={onTable} />
}

function Card({ title, unit = "number", series, t, height, onTable }: { title: string; unit?: SeriesUnit; series: TimeseriesSeries[]; t: ReturnType<typeof useTrend>; height?: number; onTable?: () => void }) {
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
      onTable={onTable}
      bare
    />
  )
}
