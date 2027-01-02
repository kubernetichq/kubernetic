import { useRef, useState, type ReactElement, type ReactNode, type Ref } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { CopyButton } from "./CopyButton"

/** One value of a list: its text, and what shows it (its link) where it isn't plain text. */
export interface TruncatedItem {
  text: string
  content?: ReactNode
}

/** The room its tooltip needs beside it: as wide as it gets (`max-w-md`), and its arrow. */
const BESIDE = 460

/**
 * Text kept to one line, ending in an ellipsis when it doesn't fit: a long
 * resource name never spills into the next column. Only when it is cut does
 * hovering show all of it, with a button to copy it. `children` is the element
 * to truncate (a link, say); without it the text is a plain span. It is
 * inline-block, not block, so a link is only as wide as its text and the rest
 * of the cell stays unclickable. A list (`items`: a route's middlewares) shows
 * a value per line there, each as the cell shows it (its link) with its own
 * copy button. All of it shows beside the text, or beneath it where neither
 * side has the room; `beneath`: always there, and wider, for sentences.
 * `shortened`: what shows is a short form of `text` (an image without its
 * registry), so hovering says all of it even where nothing is cut.
 * It is 28rem wide at most, for a table's sake, whose columns are as wide as
 * their content; what gives it a width of its own sets `--text-max`.
 */
export function TruncatedText({ text, className, children, items, beneath, shortened }: { text: string; className?: string; children?: ReactElement; items?: TruncatedItem[]; beneath?: boolean; shortened?: boolean }) {
  const ref = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const [below, setBelow] = useState(false)
  // What it stays in: the page or the details panel, short of its scrollbar; else the window (a dialog).
  const [within, setWithin] = useState<Element | null>(null)
  const onOpenChange = (next: boolean) => {
    const el = ref.current
    if (next && el) {
      const { left, right } = el.getBoundingClientRect()
      setBelow(beneath || Math.max(left, window.innerWidth - right) < BESIDE)
      setWithin(el.closest("[data-page-scroller], [data-panel-scroller]"))
    }
    setOpen(next && !!el && (!!shortened || el.scrollWidth > el.clientWidth))
  }
  const place = below ? ({ side: "bottom", align: "start", collisionPadding: 8, collisionBoundary: within } as const) : {}
  const width = below ? (beneath ? "max-w-[min(42rem,var(--radix-tooltip-content-available-width))]" : "max-w-[min(28rem,var(--radix-tooltip-content-available-width))]") : "max-w-md"
  return (
    <Tooltip hoverable open={open} onOpenChange={onOpenChange}>
      {/* The trigger renders the child, not a button: any element measures the same. */}
      <TooltipTrigger asChild ref={ref as Ref<HTMLButtonElement>} className={cn("inline-block max-w-[min(var(--text-max,28rem),100%)] truncate align-bottom", className)}>
        {children ?? <span>{text}</span>}
      </TooltipTrigger>
      {items ? (
        <TooltipContent {...place} className={cn(width, "flex-col items-stretch gap-0 py-1 pr-1.5")}>
          {items.map((item, i) => (
            // The tooltip is portaled, but React still bubbles a link's click to the table row.
            <span key={i} className="flex items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
              <span className="break-all">{item.content ?? item.text}</span>
              <CopyButton text={item.text} />
            </span>
          ))}
        </TooltipContent>
      ) : (
        <TooltipContent {...place} className={cn(width, "gap-2 pr-1.5")}>
          <span className="min-w-0 wrap-anywhere">{text}</span>
          <CopyButton text={text} />
        </TooltipContent>
      )}
    </Tooltip>
  )
}
