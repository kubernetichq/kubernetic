import { StatusDot } from "@/components/atoms/StatusBadge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { colorize, type ChartDatum, type ColorMode } from "./charts"

/**
 * Horizontal bars for comparing counts across groups, largest first. One
 * measure, one axis; the title names the series so there is no legend box.
 */
export function BarList({ data, colorMode = "single", className }: { data: ChartDatum[]; colorMode?: ColorMode; className?: string }) {
  const total = data.reduce((n, d) => n + d.value, 0)
  const max = Math.max(1, ...data.map((d) => d.value))
  const rows = colorize(data, colorMode === "category" ? "single" : colorMode).sort((a, b) => b.value - a.value)
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">No data.</p>
  return (
    <ul className={cn("flex flex-col gap-1", className)}>
      {rows.map((d) => (
        <Tooltip key={d.label}>
          <TooltipTrigger asChild>
            <li className="grid grid-cols-[minmax(6rem,38%)_1fr_3rem] items-center gap-3 rounded-md px-1 py-1 text-[13px] hover:bg-muted/60">
              <span className="flex min-w-0 items-center gap-1.5">
                {colorMode === "intent" && <StatusDot intent={d.intent ?? "neutral"} />}
                <span className="truncate">{d.label}</span>
              </span>
              <span className="h-2.5 w-full">
                <span className="block h-full rounded-r-[4px]" style={{ width: `${Math.max(2, (d.value / max) * 100)}%`, background: d.color }} />
              </span>
              <span className="text-right text-muted-foreground tabular-nums">{d.value}</span>
            </li>
          </TooltipTrigger>
          <TooltipContent side="top">
            <span className="font-medium">{d.label}</span>: {d.value} ({total ? Math.round((d.value / total) * 100) : 0}%)
          </TooltipContent>
        </Tooltip>
      ))}
    </ul>
  )
}
