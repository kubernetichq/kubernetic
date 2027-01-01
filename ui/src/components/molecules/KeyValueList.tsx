import { useRef, useState, type ReactNode, type Ref } from "react"
import { CopyButton } from "@/components/atoms/CopyButton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export interface KeyValueItem {
  label: string
  value: ReactNode
}

/**
 * A definition list: labels on the left, values on the right. `dense` lays the
 * pairs out in as many columns as its own width fits, closer together;
 * `truncate` keeps each value to one line, all of it on hovering one cut short.
 */
export function KeyValueList({
  items,
  className,
  columns = 1,
  dense,
  truncate,
}: {
  items: KeyValueItem[]
  className?: string
  columns?: 1 | 2
  dense?: boolean
  truncate?: boolean
}) {
  return (
    <dl
      className={cn(
        // A value has the rest of its row, however long.
        "grid gap-x-6 text-[13px] [--text-max:100%]",
        dense ? "grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-y-1.5" : "grid-cols-1 gap-y-2.5",
        !dense && columns === 2 && "sm:grid-cols-2",
        className,
      )}
    >
      {items.map((it) => (
        <div key={it.label} className={cn("grid min-w-0 items-start gap-3", dense ? "grid-cols-[minmax(6rem,40%)_minmax(0,1fr)]" : "grid-cols-[minmax(7rem,35%)_minmax(0,1fr)]")}>
          <dt className="truncate pt-px text-muted-foreground">{it.label}</dt>
          {truncate ? (
            <TruncatedValue>{it.value ?? <span className="text-muted-foreground">-</span>}</TruncatedValue>
          ) : (
            <dd className="min-w-0 break-words">{it.value ?? <span className="text-muted-foreground">-</span>}</dd>
          )}
        </div>
      ))}
    </dl>
  )
}

/** A value on one line, ending in an ellipsis when it doesn't fit: only then does hovering show its text, to copy. */
function TruncatedValue({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  const [text, setText] = useState<string>()
  const onOpenChange = (next: boolean) => {
    const el = ref.current
    setText(next && el && el.scrollWidth > el.clientWidth ? (el.textContent ?? undefined) : undefined)
  }
  return (
    <Tooltip hoverable open={!!text} onOpenChange={onOpenChange}>
      <TooltipTrigger asChild ref={ref as Ref<HTMLButtonElement>}>
        <dd className="min-w-0 truncate">{children}</dd>
      </TooltipTrigger>
      <TooltipContent className="max-w-md gap-2 pr-1.5">
        <span className="break-all">{text}</span>
        {text && <CopyButton text={text} />}
      </TooltipContent>
    </Tooltip>
  )
}
