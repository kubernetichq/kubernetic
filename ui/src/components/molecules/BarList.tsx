import { Link } from "react-router"
import { StatusDot } from "@/components/atoms/StatusBadge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { colorize, isFolded, selectionStyle, type ChartDatum, type ColorMode } from "./charts"

/**
 * Horizontal bars for comparing counts across groups, largest first. One
 * measure, one axis; the title names the series so there is no legend box.
 * With `onSelect`, rows toggle a selection and the others are muted; with
 * `linkTo` instead, each row is a link to what it counts.
 */
export function BarList({
  data,
  colorMode = "single",
  selected,
  onSelect,
  linkTo,
  className,
}: {
  data: ChartDatum[]
  colorMode?: ColorMode
  selected?: string
  onSelect?: (label: string | undefined) => void
  linkTo?: (label: string) => string
  className?: string
}) {
  const total = data.reduce((n, d) => n + d.value, 0)
  const max = Math.max(1, ...data.map((d) => d.value))
  const rows = colorize(data, colorMode === "category" ? "single" : colorMode).sort((a, b) => b.value - a.value)
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">No data.</p>
  return (
    <ul className={cn("flex flex-col gap-1", className)}>
      {rows.map((d) => {
        const muted = selected !== undefined && selected !== d.label
        const content = (
          <>
            <span className="flex min-w-0 items-center gap-1.5">
              {colorMode === "intent" && <StatusDot intent={d.intent ?? "neutral"} className={cn(muted && "opacity-35 saturate-[0.1]")} />}
              <span className={cn("truncate", muted && "text-muted-foreground")}>{d.label}</span>
            </span>
            <span className="h-2.5 w-full">
              <span className="block h-full rounded-r-[4px] transition-[opacity,filter]" style={{ width: `${Math.max(2, (d.value / max) * 100)}%`, background: d.color, ...selectionStyle(d.label, selected) }} />
            </span>
            <span className="text-right text-muted-foreground tabular-nums">{d.value}</span>
          </>
        )
        const row = "grid w-full grid-cols-[minmax(6rem,38%)_1fr_3rem] items-center gap-3 rounded-md px-1 py-1 text-left text-[13px] hover:bg-muted/60"
        return (
          <Tooltip key={d.label}>
            <TooltipTrigger asChild>
              <li>
                {onSelect && !isFolded(d.label) ? (
                  <button type="button" aria-pressed={selected === d.label} onClick={() => onSelect(selected === d.label ? undefined : d.label)} className={cn(row, selected === d.label && "bg-muted font-medium")}>
                    {content}
                  </button>
                ) : linkTo && !isFolded(d.label) ? (
                  <Link to={linkTo(d.label)} className={row}>
                    {content}
                  </Link>
                ) : (
                  <div className={row}>{content}</div>
                )}
              </li>
            </TooltipTrigger>
            <TooltipContent side="top">
              <span className="font-medium">{d.label}</span>: {d.value} ({total ? Math.round((d.value / total) * 100) : 0}%)
              {onSelect && <span className="block text-[11px] opacity-70">{selected === d.label ? "Click to clear the filter" : "Click to filter"}</span>}
              {!onSelect && linkTo && !isFolded(d.label) && <span className="block text-[11px] opacity-70">Click to list them</span>}
            </TooltipContent>
          </Tooltip>
        )
      })}
    </ul>
  )
}
