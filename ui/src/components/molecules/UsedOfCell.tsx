import { CopyButton } from "@/components/atoms/CopyButton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatBytes } from "@/lib/quantity"
import { cn } from "@/lib/utils"

/**
 * How much of a capacity is used, in a table cell: `used / total` over a
 * 2px meter, as wide as the figures and outside the layout, whose fill turns
 * amber from 75% and red from 90%. On hover, as for a quantity, the exact
 * capacity to copy: what the column sorts by. The exact
 * figures and share on hover.
 */
export function UsedOfCell({ used, total, exact }: { used: number; total: number; /** The capacity as written (`50Gi`): shown and copied on hover. */ exact: string }) {
  const pct = total > 0 ? Math.min((used / total) * 100, 100) : 0
  const tone = pct >= 90 ? "bg-status-critical" : pct >= 75 ? "bg-status-warning" : "bg-status-good"
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="relative inline-block whitespace-nowrap tabular-nums">
          {/* The capacity stands out: it is what the column sorts by. */}
          <span className="text-muted-foreground">{formatBytes(used)} /</span> <span className="font-semibold">{formatBytes(total)}</span>
          {/* Under the figures and out of the flow: as wide as they are, the row keeping its height, and midway between their baseline and the row's edge. */}
          <span className="absolute inset-x-0 -bottom-px h-0.5 overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label="Used">
            <span className={cn("block h-full rounded-full", tone)} style={{ width: `${pct}%` }} />
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="gap-2 pr-1.5">
        <span className="font-mono">{exact}</span>
        <CopyButton text={exact} />
      </TooltipContent>
    </Tooltip>
  )
}
