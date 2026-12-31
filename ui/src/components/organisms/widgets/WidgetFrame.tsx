import { MousePointerClick } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"
import type { ClusterObject } from "@/api/types"
import { CARD_ALONE, CARD_TITLED, CardEdgeContext } from "@/components/molecules/cardEdge"
import { TableCount, TableCountProvider, useTableCount } from "@/components/molecules/tableCount"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { usePageState } from "./pageState"

/** Explains why a widget is waiting: it is bound to something that has no value yet. */
export function WaitingForInput({ missing }: { missing: string[] }) {
  const source = missing.map((m) => m.match(/^widgets\.([\w-]+)\.selectedRow/)?.[1]).find(Boolean)
  // An object the page's own names (its view's `related`): being read, or read and not there.
  const related = missing.map((m) => m.match(/^object\.\$related\.([\w-]+)/)?.[1]).find(Boolean)
  const object = usePageState().context?.object as ClusterObject | undefined
  if (related && !object?.$related) return <Skeleton className="m-4 h-16" />
  if (related) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        {object!.$related![related] ? (
          <>
            Its {related}, {object!.$related![related].kind} <span className="font-mono">{object!.$related![related].metadata.name}</span>, has nothing to show here.
          </>
        ) : (
          <>Its {related} isn't there, or you may not read it.</>
        )}
      </p>
    )
  }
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
  titleLink,
  actions,
  children,
  background,
  bare,
  flush,
  className,
}: {
  title?: string
  description?: string
  /** Where the title leads (a table full screen), with its tooltip and the key that does the same. */
  titleLink?: { to: string; label: string; shortcut?: string }
  actions?: ReactNode
  children: ReactNode
  /** Drawn behind the card's content, over its whole box (a chart's `trend`). */
  background?: ReactNode
  /** No card chrome (stats, filters, markdown). */
  bare?: boolean
  /** Its content runs to the card's edges, under a line (a table): the card pads none of it (`CardEdgeContext`). */
  flush?: boolean
  className?: string
}) {
  // A table in it says how many rows it has beside the title; with no title, the table says it itself.
  const { count, report } = useTableCount()
  if (bare) {
    return (
      <div className={cn("flex h-full min-w-0 flex-col gap-2", className)}>
        {actions && <div className="flex justify-end">{actions}</div>}
        <TableCountProvider value={null}>{children}</TableCountProvider>
      </div>
    )
  }
  return (
    <section data-slot="widget" className={cn("relative isolate flex h-full min-w-0 flex-col rounded-xl border bg-card", className)}>
      {background && <div className="absolute inset-0 -z-10">{background}</div>}
      {(title || actions) && (
        <header className="flow-root px-4 pt-3.5 pb-2">
          {/* Floated: the text flows around the actions only as far down as they reach, so a
              chip no taller than the title (a chart's filter) never rewraps the description. */}
          {actions && <div className="float-right ml-3 flex items-center gap-2">{actions}</div>}
          {title && (
            <h3 className="flex min-w-0 items-baseline gap-1.5 text-sm font-semibold">
              <span className="truncate">
              {titleLink ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link to={titleLink.to} className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50">
                      {title}
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent shortcut={titleLink.shortcut}>{titleLink.label}</TooltipContent>
                </Tooltip>
              ) : (
                title
              )}
              </span>
              <TableCount count={count} />
            </h3>
          )}
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </header>
      )}
      <div className={cn("min-w-0 flex-1", !flush && "px-4 pb-4", !flush && !title && !actions && "pt-4")}>
        <TableCountProvider value={title ? report : null}>
          {/* Not flush, a table in it keeps its border, whatever is around the card (a list screen's page). */}
          <CardEdgeContext.Provider value={!flush ? null : title || actions ? CARD_TITLED : CARD_ALONE}>{children}</CardEdgeContext.Provider>
        </TableCountProvider>
      </div>
    </section>
  )
}
