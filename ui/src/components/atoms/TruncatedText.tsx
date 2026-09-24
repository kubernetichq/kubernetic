import { Check, Copy } from "lucide-react"
import { useRef, useState, type ReactElement, type Ref } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * Text kept to one line, ending in an ellipsis when it doesn't fit: a long
 * resource name never spills into the next column. Only when it is cut does
 * hovering show all of it, with a button to copy it. `children` is the element
 * to truncate (a link, say); without it the text is a plain span.
 */
export function TruncatedText({ text, className, children }: { text: string; className?: string; children?: ReactElement }) {
  const ref = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const copy = (e: React.MouseEvent) => {
    // The tooltip is portaled, but React still bubbles the click to the table row.
    e.stopPropagation()
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  const onOpenChange = (next: boolean) => {
    const el = ref.current
    setOpen(next && !!el && el.scrollWidth > el.clientWidth)
    if (!next) setCopied(false)
  }
  return (
    <Tooltip hoverable open={open} onOpenChange={onOpenChange}>
      {/* The trigger renders the child, not a button: any element measures the same. */}
      <TooltipTrigger asChild ref={ref as Ref<HTMLButtonElement>} className={cn("block max-w-md truncate", className)}>
        {children ?? <span>{text}</span>}
      </TooltipTrigger>
      <TooltipContent className="max-w-md gap-2 pr-1.5">
        <span className="break-all">{text}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : `Copy ${text}`}
          className="shrink-0 rounded-sm p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          {copied ? <Check className="size-3 text-status-good" /> : <Copy className="size-3" />}
        </button>
      </TooltipContent>
    </Tooltip>
  )
}
