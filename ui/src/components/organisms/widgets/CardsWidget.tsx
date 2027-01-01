import { useRef, useState, type ReactElement, type Ref } from "react"
import { Link } from "react-router"
import { useAnyResourceList, useServedTypes } from "@/api/idpHooks"
import type { CardsWidget as CardsWidgetSpec, Form } from "@/api/idp"
import type { K8sObject } from "@/api/types"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { ErrorState, PartialErrorBanner } from "@/components/molecules/ErrorState"
import { SearchInput } from "@/components/molecules/SearchInput"
import { SEARCH_KEY, TABLE_ROOT, useSearchKey } from "@/components/molecules/tableFocus"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { compareBy } from "@/lib/order"
import { getPath } from "@/lib/path"
import { formRequires, unmetRequirements } from "@/lib/requires"
import { cn } from "@/lib/utils"
import { matchesWhere } from "@/lib/where"
import { CellValue, columnHref } from "../CellValue"
import { rowKey } from "../ResourceTable"
import { FilterChips } from "./FilterChips"
import { useActiveFilters, useBoundQuery } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-3"

/** Whether each word of `q` is in something the card says, its object's name or its `spec.keywords`. */
function cardMatches(o: K8sObject, { card, groupBy }: CardsWidgetSpec, q: string): boolean {
  const paths = [card.title, card.subtitle, card.status, groupBy, "metadata.name", "spec.keywords"]
  const text = paths.map((p) => (p ? String(getPath(o, p) ?? "") : "")).join("\n").toLowerCase()
  return q.toLowerCase().split(/\s+/).every((w) => text.includes(w))
}

/** The items under each value of `path`, in the order they come; those with none last, as "Other". */
function groupItems<T>(items: T[], path: string | undefined): { name: string; items: T[] }[] {
  if (!path) return [{ name: "", items }]
  const groups = new Map<string, T[]>()
  for (const o of items) {
    const name = String(getPath(o, path) ?? "")
    groups.set(name, [...(groups.get(name) ?? []), o])
  }
  return [...groups].sort(([a], [b]) => Number(!a) - Number(!b)).map(([name, items]) => ({ name: name || "Other", items }))
}

/** Marks a card's text that may be cut short. */
const CUT = "data-may-cut"

/** All a card says, beneath it while it is hovered or focused, where any of its text (`CUT`) is cut short. `children` is the card. */
function CardHint({ title, subtitle, children }: { title: string; subtitle: string; children: ReactElement }) {
  const ref = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const cut = () => [...(ref.current?.querySelectorAll(`[${CUT}]`) ?? [])].some((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
  return (
    <Tooltip open={open} onOpenChange={(next) => setOpen(next && cut())}>
      <TooltipTrigger asChild ref={ref as Ref<HTMLButtonElement>}>
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start" collisionPadding={8} className="max-w-sm flex-col items-start gap-1">
        <span className="font-semibold">{title}</span>
        {subtitle && <span className="wrap-anywhere">{subtitle}</span>}
      </TooltipContent>
    </Tooltip>
  )
}

/** A card per object. `title`, `subtitle`, `status` and `icon` are paths into the object. */
export function CardsWidget({ widget }: { widget: CardsWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const list = useAnyResourceList(missing.length ? null : query)
  const filters = useActiveFilters(widget.filterBy)
  const served = useServedTypes()
  // Until the Clusters say what is served, none: a card never shows and then goes.
  const isPending = list.isPending || (!!widget.onlyAvailable && !served.settled)
  const [search, setSearch] = useState("")
  const rootRef = useRef<HTMLDivElement>(null)
  const searchTarget = useSearchKey(!!widget.search, rootRef)
  const q = widget.search ? search.trim() : ""
  const all = (list.data?.items ?? []).filter(
    (o) => matchesWhere(o, query.where) && matchesWhere(o, filters.where) && (!widget.onlyAvailable || !unmetRequirements(formRequires(o as unknown as Form), served).length),
  )
  const items = (q ? all.filter((o) => cardMatches(o, widget, q)) : all).sort(compareBy(widget.order))
  const c = widget.card
  const renderCard = (o: (typeof items)[number]) => {
    const href = c.link ? columnHref({ header: "", link: c.link }, o, query) : undefined
    const status = c.status ? getPath(o, c.status) : undefined
    const title = String(getPath(o, c.title) ?? o.metadata.name)
    const subtitle = c.subtitle ? String(getPath(o, c.subtitle) ?? "") : ""
    const body = (
      <div className={cn("flex h-full flex-col gap-3 rounded-xl border bg-card p-4 transition-colors", href && "hover:border-primary/40 hover:bg-accent/40")}>
        <div className="flex items-start gap-3">
          {c.icon && (
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
              <DynamicIcon name={String(getPath(o, c.icon) ?? "")} />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p {...{ [CUT]: "" }} className="truncate text-sm font-semibold">{title}</p>
            {subtitle && <p {...{ [CUT]: "" }} className="line-clamp-3 text-xs text-muted-foreground">{subtitle}</p>}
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
    return (
      <CardHint key={rowKey(o)} title={title} subtitle={subtitle}>
        {href ? (
          <Link to={href} className="block rounded-xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            {body}
          </Link>
        ) : (
          <div>{body}</div>
        )}
      </CardHint>
    )
  }
  return (
    <WidgetFrame title={widget.title} description={widget.description} bare={!widget.title} actions={filters.active.length ? <FilterChips active={filters.active} onClear={filters.clear} /> : undefined}>
      {missing.length ? (
        <WaitingForInput missing={missing} />
      ) : list.isError ? (
        <ErrorState error={list.error} />
      ) : (
        <div ref={rootRef} className="flex flex-col gap-3" {...(widget.search && { [TABLE_ROOT]: "" })}>
          {list.data && !list.isError && <PartialErrorBanner errors={list.data.errors} />}
          {widget.search && (
            <SearchInput
              value={search}
              onChange={setSearch}
              shortcut={searchTarget ? SEARCH_KEY : undefined}
              // Esc leaves the box, its query kept, and goes no further, as a table's.
              onKeyDown={(e) => {
                if (e.key !== "Escape") return
                e.preventDefault()
                e.stopPropagation()
                e.currentTarget.blur()
              }}
              className="max-w-80"
            />
          )}
          {isPending ? (
            <div className={GRID}>
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-36 rounded-xl" />
              ))}
            </div>
          ) : q && !items.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Nothing matches “{q}”.</p>
          ) : (
            groupItems(items, widget.groupBy).map((g) => (
              <section key={g.name} aria-label={g.name || undefined} className="flex flex-col gap-3 not-first:mt-3">
                {g.name && <h4 className="text-sm font-semibold">{g.name}</h4>}
                <div className={GRID}>{g.items.map(renderCard)}</div>
              </section>
            ))
          )}
        </div>
      )}
    </WidgetFrame>
  )
}
