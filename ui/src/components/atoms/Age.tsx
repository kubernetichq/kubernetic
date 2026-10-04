import { useAgeText } from "@/lib/clock"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { CopyButton } from "./CopyButton"

/**
 * Relative time ("3d", "in 4d") with the absolute timestamp on hover, to copy
 * as the API wrote it. It opens to the left: ages end a table's row. It counts
 * on by itself ("3s", "4s"), whether or not its object changes.
 */
export function Age({ timestamp }: { timestamp: string | undefined }) {
  const text = useAgeText(timestamp ? new Date(timestamp).getTime() : undefined)
  if (!timestamp || text === undefined) return <span className="text-muted-foreground">—</span>
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>
        <time dateTime={timestamp} className="tabular-nums whitespace-nowrap">
          {text}
        </time>
      </TooltipTrigger>
      <TooltipContent side="left" className="gap-2 pr-1.5">
        <span>{new Date(timestamp).toLocaleString()}</span>
        <CopyButton text={timestamp} />
      </TooltipContent>
    </Tooltip>
  )
}
