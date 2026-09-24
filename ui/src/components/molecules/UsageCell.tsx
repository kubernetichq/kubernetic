import { Quantity } from "@/components/atoms/Quantity"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Usage } from "@/lib/usage"

/**
 * One row's CPU or memory use, as `kubectl top` gives it. A dash says why
 * there is none on hover: no running pods, pods it can't tell, no
 * metrics-server.
 */
export function UsageCell({ usage, field, loading, note }: { usage: Usage | undefined; field: "cpu" | "memory"; loading?: boolean; note?: string }) {
  if (loading) return <Skeleton className="h-4 w-12" />
  const why = note ?? (!usage ? "Its pods can't be told by a selector: see its page" : !usage.pods ? "No running pods" : undefined)
  if (why || !usage) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="cursor-default text-muted-foreground">
            —
          </span>
        </TooltipTrigger>
        <TooltipContent>{why}</TooltipContent>
      </Tooltip>
    )
  }
  // As kubectl top writes them, for the exact value on hover.
  const exact = field === "cpu" ? `${Math.round(usage.cpu * 1000)}m` : `${Math.round(usage.memory / 2 ** 20)}Mi`
  return <Quantity value={exact} unit={field === "cpu" ? "cpu" : "bytes"} />
}
