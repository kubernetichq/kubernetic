import { X } from "lucide-react"
import { useMemo } from "react"
import { useResourceList } from "@/api/hooks"
import type { ChartWidget as ChartWidgetSpec } from "@/api/idp"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { Skeleton } from "@/components/ui/skeleton"
import { BarList } from "@/components/molecules/BarList"
import type { ChartDatum } from "@/components/molecules/charts"
import { ErrorState, PartialErrorBanner } from "@/components/molecules/ErrorState"
import { StackedBar } from "@/components/molecules/StackedBar"
import { getPath } from "@/lib/path"
import { paths } from "@/lib/routing"
import { intentOf } from "@/lib/status"
import { matchesWhere } from "@/lib/where"
import { useDrillPage } from "./drill"
import { useBoundQuery, usePageState } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

/** The group of objects without a value, which filters as `missing`. */
const NONE = "(none)"

/**
 * Counts objects per value of `groupBy`. Status-like groups are colored by
 * intent. When `selectable`, the clicked group is published as
 * `widgets.<id>.value` so tables can filter on it. On a Page, its title opens
 * what it counts as a table full screen (`/p/<page>/<chart>`), grouped by
 * `groupBy`.
 */
export function ChartWidget({ widget }: { widget: ChartWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const { widgets, setWidget } = usePageState()
  const selected = widget.selectable ? (widgets[widget.id]?.value as string | undefined) || undefined : undefined
  const onSelect = widget.selectable
    ? (label: string | undefined) =>
        setWidget(widget.id, {
          value: label,
          filter: label ? { label, where: [label === NONE ? { path: widget.groupBy, op: "missing" } : { path: widget.groupBy, op: "eq", value: label }] } : undefined,
        })
    : undefined
  const list = useResourceList(missing.length ? null : query)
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
  // On a Page, the title opens what it counts as a table full screen, grouped as it counts.
  const drillPage = useDrillPage()
  const titleLink = drillPage ? { to: paths.pageTable(drillPage, widget.id), label: "Open what it counts as a table" } : undefined
  return (
    <WidgetFrame
      title={widget.title}
      description={widget.description}
      titleLink={titleLink}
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
            <StackedBar data={data} colorMode={byIntent ? "intent" : "category"} selected={selected} onSelect={onSelect} />
          ) : (
            <BarList data={data} colorMode={byIntent ? "intent" : "single"} selected={selected} onSelect={onSelect} />
          )}
        </div>
      )}
    </WidgetFrame>
  )
}
