import { Link } from "react-router"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { colorize, isFolded, selectionStyle, type ChartDatum, type ColorMode } from "./charts"

/**
 * Parts of a whole on one bar, with a legend that always names every part.
 * With `onSelect`, segments and legend entries toggle a selection; the rest
 * are muted so the active filter is obvious. With `linkTo` instead, each
 * segment and legend entry is a link to what it counts.
 */
export function StackedBar({
  data,
  colorMode = "category",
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
  const parts = colorize(data.filter((d) => d.value > 0), colorMode)
  const total = parts.reduce((n, d) => n + d.value, 0)
  if (!total) return <p className="py-6 text-center text-sm text-muted-foreground">No data.</p>
  const toggle = (label: string) => onSelect?.(selected === label ? undefined : label)
  const selectable = (label: string) => !!onSelect && !isFolded(label)
  const linked = (label: string) => !onSelect && !!linkTo && !isFolded(label)
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="flex h-3 w-full gap-[2px]" role={onSelect || linkTo ? "group" : "img"} aria-label={parts.map((p) => `${p.label}: ${p.value}`).join(", ")}>
        {parts.map((p, i) => {
          const shape = cn("block h-full min-w-[3px] transition-[opacity,filter]", i === 0 && "rounded-l-[4px]", i === parts.length - 1 && "rounded-r-[4px]")
          const style = { flexGrow: p.value, flexBasis: 0, background: p.color, ...selectionStyle(p.label, selected) }
          return (
            <Tooltip key={p.label}>
              <TooltipTrigger asChild>
                {selectable(p.label) ? (
                  <button type="button" aria-pressed={selected === p.label} aria-label={`Filter by ${p.label}`} onClick={() => toggle(p.label)} className={cn(shape, "cursor-pointer hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none")} style={style} />
                ) : linked(p.label) ? (
                  <Link to={linkTo!(p.label)} aria-label={`List ${p.label}`} className={cn(shape, "hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none")} style={style} />
                ) : (
                  <span className={cn(shape, "hover:opacity-80")} style={style} />
                )}
              </TooltipTrigger>
              <TooltipContent side="top">
                <span className="font-medium">{p.label}</span>: {p.value} ({Math.round((p.value / total) * 100)}%)
                {selectable(p.label) && <span className="block text-[11px] opacity-70">{selected === p.label ? "Click to clear the filter" : "Click to filter"}</span>}
                {linked(p.label) && <span className="block text-[11px] opacity-70">Click to list them</span>}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      <ul className="flex flex-wrap gap-x-1 gap-y-1 text-xs">
        {parts.map((p) => {
          const body = (
            <>
              <span aria-hidden className="size-2.5 shrink-0 rounded-[3px] transition-[opacity,filter]" style={{ background: p.color, ...selectionStyle(p.label, selected) }} />
              <TruncatedText text={p.label} className={cn("min-w-0", selected !== undefined && selected !== p.label && "text-muted-foreground")} />
              <span className="shrink-0 text-muted-foreground tabular-nums">{p.value}</span>
            </>
          )
          return (
            <li key={p.label} className="min-w-0 max-w-full">
              {selectable(p.label) ? (
                <button
                  type="button"
                  aria-pressed={selected === p.label}
                  onClick={() => toggle(p.label)}
                  className={cn("flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left hover:bg-muted", selected === p.label && "bg-muted font-medium")}
                >
                  {body}
                </button>
              ) : linked(p.label) ? (
                <Link to={linkTo!(p.label)} className="flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left hover:bg-muted">
                  {body}
                </Link>
              ) : (
                <span className="flex max-w-full items-center gap-1.5 px-1.5 py-0.5">{body}</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
