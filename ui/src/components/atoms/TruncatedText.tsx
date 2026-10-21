import { useRef, useState, type ReactElement, type ReactNode, type Ref } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { CopyButton } from "./CopyButton"

/** One value of a list: its text, and what shows it (its link) where it isn't plain text. */
export interface TruncatedItem {
  text: string
  content?: ReactNode
}

/**
 * Text kept to one line, ending in an ellipsis when it doesn't fit: a long
 * resource name never spills into the next column. Only when it is cut does
 * hovering show all of it, with a button to copy it. `children` is the element
 * to truncate (a link, say); without it the text is a plain span. It is
 * inline-block, not block, so a link is only as wide as its text and the rest
 * of the cell stays unclickable. A list (`items`: a route's middlewares) shows
 * a value per line there, each as the cell shows it (its link) with its own
 * copy button.
 */
export function TruncatedText({ text, className, children, items }: { text: string; className?: string; children?: ReactElement; items?: TruncatedItem[] }) {
  const ref = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const onOpenChange = (next: boolean) => {
    const el = ref.current
    setOpen(next && !!el && el.scrollWidth > el.clientWidth)
  }
  return (
    <Tooltip hoverable open={open} onOpenChange={onOpenChange}>
      {/* The trigger renders the child, not a button: any element measures the same. */}
      <TooltipTrigger asChild ref={ref as Ref<HTMLButtonElement>} className={cn("inline-block max-w-[min(28rem,100%)] truncate align-bottom", className)}>
        {children ?? <span>{text}</span>}
      </TooltipTrigger>
      {items ? (
        <TooltipContent className="max-w-md flex-col items-stretch gap-0 py-1 pr-1.5">
          {items.map((item, i) => (
            // The tooltip is portaled, but React still bubbles a link's click to the table row.
            <span key={i} className="flex items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
              <span className="break-all">{item.content ?? item.text}</span>
              <CopyButton text={item.text} />
            </span>
          ))}
        </TooltipContent>
      ) : (
        <TooltipContent className="max-w-md gap-2 pr-1.5">
          <span className="break-all">{text}</span>
          <CopyButton text={text} />
        </TooltipContent>
      )}
    </Tooltip>
  )
}
