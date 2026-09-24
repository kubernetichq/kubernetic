import { Check, Copy } from "lucide-react"
import { useState } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatQuantity, parseQuantity, type QuantityUnit } from "@/lib/quantity"
import { cn } from "@/lib/utils"

/**
 * A Kubernetes quantity written for people (`16Gi` → `16 GiB`, `7860m` →
 * `7.86 cores`). Hovering shows the exact value, with a button to copy it.
 * What isn't a quantity shows as it is.
 */
export function Quantity({ value, unit, className }: { value: string | number; unit: QuantityUnit; className?: string }) {
  const exact = String(value)
  const parsed = parseQuantity(value)
  const [copied, setCopied] = useState(false)
  if (parsed === undefined) return <span className={className}>{exact}</span>
  const copy = (e: React.MouseEvent) => {
    // The tooltip is portaled, but React still bubbles the click to the table row.
    e.stopPropagation()
    void navigator.clipboard?.writeText(exact).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <Tooltip onOpenChange={(open) => !open && setCopied(false)}>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("cursor-default tabular-nums underline decoration-muted-foreground/40 decoration-dotted underline-offset-4", className)}>
          {formatQuantity(parsed, unit)}
        </span>
      </TooltipTrigger>
      <TooltipContent className="pointer-events-auto gap-2 pr-1.5">
        <span className="font-mono">{exact}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : `Copy ${exact}`}
          className="rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {copied ? <Check className="size-3 text-status-good" /> : <Copy className="size-3" />}
        </button>
      </TooltipContent>
    </Tooltip>
  )
}
