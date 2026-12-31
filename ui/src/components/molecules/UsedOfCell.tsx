import { CopyButton } from "@/components/atoms/CopyButton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatQuantity, type QuantityUnit } from "@/lib/quantity"
import { cn } from "@/lib/utils"

/**
 * How much of a capacity is used, in a table cell: the figure the column sorts
 * by alone (the capacity, or what is used: a node's usage of what it can
 * allocate), over a 2px meter of a steady width, outside the layout, whose fill
 * turns amber from 75% and red from 90%. On hover, that figure exactly, to
 * copy, and the other one with the share.
 */
export function UsedOfCell({
  used,
  total,
  exact,
  unit = "bytes",
  sortsBy = "total",
  of,
  align = "right",
}: {
  used: number
  total: number
  /** The figure the column sorts by, as written (`50Gi`, `1830m`): copied on hover. */
  exact: string
  unit?: QuantityUnit
  sortsBy?: "used" | "total"
  /** What the total is (`requested`, `allocatable`): the share is said of it on hover. */
  of?: string
  align?: "left" | "right"
}) {
  const share = total > 0 ? (used / total) * 100 : 0
  const pct = Math.min(share, 100)
  const tone = pct >= 90 ? "bg-status-critical" : pct >= 75 ? "bg-status-warning" : "bg-status-good"
  const detail = sortsBy === "used" ? `${Math.round(share)}% of ${formatQuantity(total, unit)}${of ? ` ${of}` : ""}` : `${formatQuantity(used, unit)} used · ${Math.round(share)}%`
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>
        {/* At least as wide as most figures, so the meters down a column are as long as each other and compare. */}
        <span tabIndex={0} className={cn("relative inline-block min-w-14 whitespace-nowrap tabular-nums", align === "right" && "text-right")}>
          {formatQuantity(sortsBy === "used" ? used : total, unit)}
          {/* Under the figure and out of the flow: as wide as the cell, the row keeping its height, and midway between its baseline and the row's edge. */}
          <span className="absolute inset-x-0 -bottom-px h-0.5 overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Used">
            <span className={cn("block h-full rounded-full", tone)} style={{ width: `${pct}%` }} />
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="gap-2 pr-1.5">
        <span className="font-mono">{exact}</span>
        <span className="text-muted-foreground">{detail}</span>
        <CopyButton text={exact} />
      </TooltipContent>
    </Tooltip>
  )
}
