import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { colorize, type ChartDatum, type ColorMode } from "./charts"

/** Parts of a whole on one bar, with a legend that always names every part. */
export function StackedBar({ data, colorMode = "category", className }: { data: ChartDatum[]; colorMode?: ColorMode; className?: string }) {
  const parts = colorize(data.filter((d) => d.value > 0), colorMode)
  const total = parts.reduce((n, d) => n + d.value, 0)
  if (!total) return <p className="py-6 text-center text-sm text-muted-foreground">No data.</p>
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="flex h-3 w-full gap-[2px]" role="img" aria-label={parts.map((p) => `${p.label}: ${p.value}`).join(", ")}>
        {parts.map((p, i) => (
          <Tooltip key={p.label}>
            <TooltipTrigger asChild>
              <span
                className={cn("block h-full min-w-[3px] transition-opacity hover:opacity-80", i === 0 && "rounded-l-[4px]", i === parts.length - 1 && "rounded-r-[4px]")}
                style={{ flexGrow: p.value, flexBasis: 0, background: p.color }}
              />
            </TooltipTrigger>
            <TooltipContent side="top">
              <span className="font-medium">{p.label}</span>: {p.value} ({Math.round((p.value / total) * 100)}%)
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: p.color }} />
            <span>{p.label}</span>
            <span className="text-muted-foreground tabular-nums">{p.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
