import { useMemo } from "react"
import { useResourceList } from "@/api/hooks"
import type { ChartWidget as ChartWidgetSpec } from "@/api/idp"
import { Skeleton } from "@/components/ui/skeleton"
import { BarList } from "@/components/molecules/BarList"
import type { ChartDatum } from "@/components/molecules/charts"
import { ErrorState, PartialErrorBanner } from "@/components/molecules/ErrorState"
import { StackedBar } from "@/components/molecules/StackedBar"
import { getPath } from "@/lib/path"
import { intentOf } from "@/lib/status"
import { matchesWhere } from "@/lib/where"
import { useBound } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

/** Counts objects per value of `groupBy`. Status-like groups are colored by intent. */
export function ChartWidget({ widget }: { widget: ChartWidgetSpec }) {
  const { value: query, missing } = useBound(widget.query)
  const list = useResourceList(missing.length ? null : query)
  const data = useMemo<ChartDatum[]>(() => {
    const counts = new Map<string, number>()
    for (const o of list.data?.items ?? []) {
      if (!matchesWhere(o, query.where)) continue
      const v = getPath(o, widget.groupBy)
      const k = v === undefined || v === null || v === "" ? "(none)" : String(v)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    return [...counts].map(([label, value]) => ({ label, value, intent: intentOf(label, widget.intents) }))
  }, [list.data, widget.groupBy, widget.intents, query.where])
  const byIntent = data.length > 0 && data.filter((d) => d.intent !== "neutral").length >= Math.ceil(data.length / 2)
  return (
    <WidgetFrame title={widget.title} description={widget.description}>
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
          {widget.chart === "stacked" ? <StackedBar data={data} colorMode={byIntent ? "intent" : "category"} /> : <BarList data={data} colorMode={byIntent ? "intent" : "single"} />}
        </div>
      )}
    </WidgetFrame>
  )
}
