import { MousePointerClick } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** Explains why a widget is waiting: it is bound to something that has no value yet. */
export function WaitingForInput({ missing }: { missing: string[] }) {
  const source = missing.map((m) => m.match(/^widgets\.([\w-]+)\.selectedRow/)?.[1]).find(Boolean)
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
      <MousePointerClick className="size-5" />
      {source ? (
        <p>
          Select a row in <span className="font-mono text-foreground">{source}</span> to fill this in.
        </p>
      ) : (
        <p>
          Waiting for <span className="font-mono text-foreground">{missing[0]}</span>.
        </p>
      )}
    </div>
  )
}

export function WidgetFrame({
  title,
  description,
  actions,
  children,
  bare,
  className,
}: {
  title?: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  /** No card chrome (stats, filters, markdown). */
  bare?: boolean
  className?: string
}) {
  if (bare) {
    return (
      <div className={cn("flex h-full min-w-0 flex-col gap-2", className)}>
        {actions && <div className="flex justify-end">{actions}</div>}
        {children}
      </div>
    )
  }
  return (
    <section data-slot="widget" className={cn("flex h-full min-w-0 flex-col rounded-xl border bg-card", className)}>
      {(title || actions) && (
        <header className="flex items-start gap-3 px-4 pt-3.5 pb-2">
          <div className="min-w-0">
            {title && <h3 className="truncate text-sm font-semibold">{title}</h3>}
            {description && <p className="text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn("min-w-0 flex-1 px-4 pb-4", !title && !actions && "pt-4")}>{children}</div>
    </section>
  )
}
