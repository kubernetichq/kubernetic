import { formatAge } from "@/lib/k8s"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/** Relative time ("3d", "in 4d") with the absolute timestamp on hover. */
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
      <TooltipContent>{new Date(timestamp).toLocaleString()}</TooltipContent>
    </Tooltip>
  )
}
