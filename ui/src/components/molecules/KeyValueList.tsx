import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface KeyValueItem {
  label: string
  value: ReactNode
}

/** A definition list: labels on the left, values on the right. */
export function KeyValueList({ items, className, columns = 1 }: { items: KeyValueItem[]; className?: string; columns?: 1 | 2 }) {
  return (
    <dl className={cn("grid grid-cols-1 gap-x-6 gap-y-2.5 text-[13px]", columns === 2 && "sm:grid-cols-2", className)}>
      {items.map((it) => (
        <div key={it.label} className="grid min-w-0 grid-cols-[minmax(7rem,35%)_minmax(0,1fr)] items-start gap-3">
          <dt className="truncate pt-px text-muted-foreground">{it.label}</dt>
          <dd className="min-w-0 break-words">{it.value ?? <span className="text-muted-foreground">—</span>}</dd>
        </div>
      ))}
    </dl>
  )
}
