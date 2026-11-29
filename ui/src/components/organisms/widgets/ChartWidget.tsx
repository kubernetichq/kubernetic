import { X } from "lucide-react"
import { useMemo } from "react"
import { useResourceList } from "@/api/hooks"
import type { ChartWidget as ChartWidgetSpec } from "@/api/idp"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { Skeleton } from "@/components/ui/skeleton"
import { BarList } from "@/components/molecules/BarList"
import { ChartTrend } from "@/components/molecules/ChartTrend"
import { colorize, selectionStyle, type ChartDatum, type ColorMode } from "@/components/molecules/charts"
import { ErrorState, PartialErrorBanner } from "@/components/molecules/ErrorState"
import { StackedBar } from "@/components/molecules/StackedBar"
import { getPath } from "@/lib/path"
import { paths } from "@/lib/routing"
import { intentOf } from "@/lib/status"
import { slimPath, slimQuery, slimWhere } from "@/lib/slim"
import { matchesWhere } from "@/lib/where"
import { useDrillPage } from "./drill"
import { useBoundQuery, usePageState, type WidgetState } from "./pageState"
import { useTrend } from "./trend"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

/** The group of objects without a value, which filters as `missing`. */
const NONE = "(none)"

/** The filter one of a chart's groups stands for: `groupBy` equals its value (is missing, for the group of none). */
export function chartFilter(widget: ChartWidgetSpec, label: string): WidgetState {
  const where = label === NONE ? { path: widget.groupBy, op: "missing" as const } : { path: widget.groupBy, op: "eq" as const, value: label }
  return { value: label, filter: { label, where: [where] } }
}

/**
 * What a chart counts: its objects per value of `groupBy`, and how it colors
 * them (status-like groups by intent). Read where the chart's groups need
 * the chart's colors: the chart, and its trend full size over its table.
 */
export function useChartGroups(widget: ChartWidgetSpec) {
  const { value: query, missing } = useBoundQuery(widget.query)
  // Metadata-only when what it groups and filters by reads no more.
  const list = useResourceList(missing.length ? null : slimQuery(query, slimPath(widget.groupBy, query) && slimWhere(query.where, query)))
  const data = useMemo<ChartDatum[]>(() => {
    const counts = new Map<string, number>()
    for (const o of list.data?.items ?? []) {
      if (!matchesWhere(o, query.where)) continue
      const v = getPath(o, widget.groupBy)
      const k = v === undefined || v === null || v === "" ? NONE : String(v)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    return [...counts].map(([label, value]) => ({ label, value, intent: intentOf(label, widget.intents) }))
  }, [list.data, widget.groupBy, widget.intents, query.where])
  const byIntent = data.length > 0 && data.filter((d) => d.intent !== "neutral").length >= Math.ceil(data.length / 2)
  const colorMode: ColorMode = byIntent ? "intent" : widget.chart === "stacked" ? "category" : "single"
  return { list, data, colorMode, missing }
}

/** Each group's color in the chart; one it doesn't show now (gone since), neutral. */
export function groupColors(data: ChartDatum[], colorMode: ColorMode): (label: string) => string {
  const colors = new Map(colorize(data.filter((d) => d.value > 0), colorMode).map((d) => [d.label, d.color]))
  return (label) => colors.get(label) ?? "var(--status-neutral)"
}

/**
 * Counts objects per value of `groupBy`. Status-like groups are colored by
 * intent. When `selectable`, the clicked group is published as
 * `widgets.<id>.value` so tables can filter on it. On a Page, its title opens
 * what it counts as a table full screen (`/p/<page>/<chart>`), grouped by
 * `groupBy`; on one that doesn't select, each group opens that table
 * filtered by it (`?group=`). With a `trend`, its groups over time from Prometheus are drawn
 * behind it, each in its color.
 */
export function ChartWidget({ widget }: { widget: ChartWidgetSpec }) {
  const { widgets, setWidget } = usePageState()
  const selected = widget.selectable ? (widgets[widget.id]?.value as string | undefined) || undefined : undefined
  const onSelect = widget.selectable
    ? (label: string | undefined) => setWidget(widget.id, label ? chartFilter(widget, label) : { value: undefined, filter: undefined })
    : undefined
  const { list, data, colorMode, missing } = useChartGroups(widget)
  // On a Page, the title opens what it counts as a table full screen, grouped as it counts,
  // and a group (on a chart that doesn't select) that table filtered by it.
  const drillPage = useDrillPage()
  const titleLink = drillPage ? { to: paths.pageTable(drillPage, widget.id), label: "Open what it counts as a table" } : undefined
  const linkTo = drillPage && !onSelect ? (label: string) => paths.pageTableGroup(drillPage, widget.id, label) : undefined
  return (
    <WidgetFrame
      title={widget.title}
      description={widget.description}
      titleLink={titleLink}
      background={widget.trend && <Trend widget={widget} trend={widget.trend} data={data} colorMode={colorMode} selected={selected} />}
      actions={
        selected && (
          <button
            type="button"
            onClick={() => onSelect?.(undefined)}
            className="flex h-5 items-center gap-1 rounded-full border bg-muted px-2 text-[11px] leading-none font-medium hover:bg-accent"
            aria-label={`Clear filter ${selected}`}
          >
            <TruncatedText text={selected} className="max-w-40" /> <X className="size-3 shrink-0" />
          </button>
        )
      }
    >
      {missing.length ? (
        <WaitingForInput missing={missing} />
      ) : list.isPending ? (
        <div className="flex flex-col gap-2">
          {[70, 45, 30].map((w) => <Skeleton key={w} className="h-4" style={{ width: `${w}%` }} />)}
        </div>
      ) : list.isError ? (
        <ErrorState error={list.error} />
      ) : (
        <div className="flex flex-col gap-3">
          <PartialErrorBanner errors={list.data.errors} />
          {widget.chart === "stacked" ? (
            <StackedBar data={data} colorMode={colorMode} selected={selected} onSelect={onSelect} linkTo={linkTo} />
          ) : (
            <BarList data={data} colorMode={colorMode} selected={selected} onSelect={onSelect} linkTo={linkTo} />
          )}
        </div>
      )}
    </WidgetFrame>
  )
}

/** The chart's groups over time, behind it: each series the group its `legend` names, in that group's color (one the chart doesn't show now, neutral). */
function Trend({ widget, trend, data, colorMode, selected }: { widget: ChartWidgetSpec; trend: NonNullable<ChartWidgetSpec["trend"]>; data: ChartDatum[]; colorMode: ColorMode; selected?: string }) {
  const { series, start, end, step } = useTrend({ query: trend.query, cluster: trend.cluster ?? widget.query.cluster, source: trend.source, legend: trend.legend })
  const colorOf = groupColors(data, colorMode)
  const layers = [...series]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([label, points]) => ({ label, points, color: colorOf(label), style: selectionStyle(label, selected) }))
  if (!layers.length) return null
  return <ChartTrend layers={layers} start={start} end={end} step={step} />
}
