import { CopyButton } from "@/components/atoms/CopyButton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatQuantity, type QuantityUnit } from "@/lib/quantity"
import { cn } from "@/lib/utils"

/**
 * How much of a capacity is used, in a table cell: `used / total` over a
 * 2px meter, as wide as the figures and outside the layout, whose fill turns
 * amber from 75% and red from 90%. The figure the column sorts by stands
 * out: the capacity, or what is used (a node's usage of what it can
 * allocate). On hover, as for a quantity, that figure exactly, to copy.
 */
export function UsedOfCell({
  used,
  total,
  exact,
  unit = "bytes",
  sortsBy = "total",
  of,
}: {
  used: number
  total: number
  /** The figure the column sorts by, as written (`50Gi`, `1830m`): shown and copied on hover. */
  exact: string
  unit?: QuantityUnit
  sortsBy?: "used" | "total"
  /** What the total is (`requested`, `allocatable`): the share is said of it on hover. */
  of?: string
}) {
  const pct = total > 0 ? Math.min((used / total) * 100, 100) : 0
  const tone = pct >= 90 ? "bg-status-critical" : pct >= 75 ? "bg-status-warning" : "bg-status-good"
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="relative inline-block whitespace-nowrap tabular-nums">
          {/* The figure the column sorts by stands out. */}
          <span className={sortsBy === "used" ? "font-semibold" : "text-muted-foreground"}>{formatQuantity(used, unit)}</span>{" "}
          <span className={sortsBy === "total" ? "font-semibold" : "text-muted-foreground"}>
            <span className="text-muted-foreground">/</span> {formatQuantity(total, unit)}
          </span>
          {/* Under the figures and out of the flow: as wide as they are, the row keeping its height, and midway between their baseline and the row's edge. */}
          <span className="absolute inset-x-0 -bottom-px h-0.5 overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Used">
            <span className={cn("block h-full rounded-full", tone)} style={{ width: `${pct}%` }} />
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="gap-2 pr-1.5">
        <span className="font-mono">{exact}</span>
        {of && <span className="text-muted-foreground">{Math.round(total > 0 ? (used / total) * 100 : 0)}% of {of}</span>}
        <CopyButton text={exact} />
      </TooltipContent>
    </Tooltip>
  )
}
