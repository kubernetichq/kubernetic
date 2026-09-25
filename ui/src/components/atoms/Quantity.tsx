import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatQuantity, parseQuantity, type QuantityUnit } from "@/lib/quantity"
import { cn } from "@/lib/utils"
import { CopyButton } from "./CopyButton"

/**
 * A Kubernetes quantity written for people (`16Gi` → `16 GiB`, `7860m` →
 * `7.86 cores`). Hovering shows the exact value, with a button to copy it.
 * What isn't a quantity shows as it is.
 */
export function Quantity({ value, unit, className }: { value: string | number; unit: QuantityUnit; className?: string }) {
  const exact = String(value)
  const parsed = parseQuantity(value)
  if (parsed === undefined) return <span className={className}>{exact}</span>
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("tabular-nums underline decoration-muted-foreground/40 decoration-dotted underline-offset-4", className)}>
          {formatQuantity(parsed, unit)}
        </span>
      </TooltipTrigger>
      <TooltipContent className="gap-2 pr-1.5">
        <span className="font-mono">{exact}</span>
        <CopyButton text={exact} />
      </TooltipContent>
    </Tooltip>
  )
}
