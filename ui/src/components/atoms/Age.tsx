import { formatAge } from "@/lib/k8s"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { CopyButton } from "./CopyButton"

/**
 * Relative time ("3d", "in 4d") with the absolute timestamp on hover, to copy
 * as the API wrote it. It opens to the left: ages end a table's row.
 */
export function Age({ timestamp }: { timestamp: string | undefined }) {
  if (!timestamp) return <span className="text-muted-foreground">—</span>
  const t = new Date(timestamp).getTime()
  const future = t > Date.now() + 1000
  const text = future ? `in ${formatAge(new Date(Date.now() - (t - Date.now())).toISOString())}` : formatAge(timestamp)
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
