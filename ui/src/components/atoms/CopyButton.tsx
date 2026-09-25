import { Check, Copy } from "lucide-react"
import { useState } from "react"
import { cn } from "@/lib/utils"

/**
 * Copies `text`, for a hoverable tooltip's exact value: a check for a moment
 * once copied. Clicking it doesn't reach the table row the tooltip is over.
 */
export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = (e: React.MouseEvent) => {
    // The tooltip is portaled, but React still bubbles the click to the table row.
    e.stopPropagation()
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? "Copied" : `Copy ${text}`}
      className={cn("shrink-0 rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", className)}
    >
      {copied ? <Check className="size-3 text-status-good" /> : <Copy className="size-3" />}
    </button>
  )
}
