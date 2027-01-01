import { Link } from "react-router"
import { useAnyResourceList, useServedTypes } from "@/api/idpHooks"
import type { CardsWidget as CardsWidgetSpec, Form } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { ErrorState, PartialErrorBanner } from "@/components/molecules/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { getPath } from "@/lib/path"
import { formRequires, unmetRequirements } from "@/lib/requires"
import { cn } from "@/lib/utils"
import { matchesWhere } from "@/lib/where"
import { CellValue, columnHref } from "../CellValue"
import { rowKey } from "../ResourceTable"
import { FilterChips } from "./FilterChips"
import { useActiveFilters, useBoundQuery } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

/** A card per object. `title`, `subtitle`, `status` and `icon` are paths into the object. */
export function CardsWidget({ widget }: { widget: CardsWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const list = useAnyResourceList(missing.length ? null : query)
  const filters = useActiveFilters(widget.filterBy)
  const served = useServedTypes()
  // Until the Clusters say what is served, none: a card never shows and then goes.
  const isPending = list.isPending || (!!widget.onlyAvailable && !served.settled)
  const items = (list.data?.items ?? []).filter(
    (o) => matchesWhere(o, query.where) && matchesWhere(o, filters.where) && (!widget.onlyAvailable || !unmetRequirements(formRequires(o as unknown as Form), served).length),
  )
  const c = widget.card
  return (
    <WidgetFrame title={widget.title} description={widget.description} bare={!widget.title} actions={filters.active.length ? <FilterChips active={filters.active} onClear={filters.clear} /> : undefined}>
      {missing.length ? (
        <WaitingForInput missing={missing} />
      ) : list.isError ? (
        <ErrorState error={list.error} />
      ) : (
        <div className="flex flex-col gap-3">
          {list.data && !list.isError && <PartialErrorBanner errors={list.data.errors} />}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-3">
            {isPending
              ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-xl" />)
              : items.map((o) => {
                  const href = c.link ? columnHref({ header: "", link: c.link }, o, query) : undefined
                  const status = c.status ? getPath(o, c.status) : undefined
                  const body = (
                    <div className={cn("flex h-full flex-col gap-3 rounded-xl border bg-card p-4 transition-colors", href && "hover:border-primary/40 hover:bg-accent/40")}>
                      <div className="flex items-start gap-3">
                        {c.icon && (
                          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                            <DynamicIcon name={String(getPath(o, c.icon) ?? "")} />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">{String(getPath(o, c.title) ?? o.metadata.name)}</p>
                          {c.subtitle && <p className="line-clamp-2 text-xs text-muted-foreground">{String(getPath(o, c.subtitle) ?? "")}</p>}
                        </div>
                        {status !== undefined && <StatusBadge value={String(status)} />}
                      </div>
                      {!!c.fields?.length && (
                        <dl className="mt-auto grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                          {c.fields.map((f) => (
                            <div key={f.header} className="min-w-0">
                              <dt className="text-muted-foreground">{f.header}</dt>
                              <dd className="truncate">
                                <CellValue column={f} obj={o} type={query} />
                              </dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                  )
                  return href ? (
                    <Link key={rowKey(o)} to={href} className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
                      {body}
                    </Link>
                  ) : (
                    <div key={rowKey(o)}>{body}</div>
                  )
                })}
          </div>
        </div>
      )}
    </WidgetFrame>
  )
}
