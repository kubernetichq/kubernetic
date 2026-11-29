import { useMemo, type ReactNode } from "react"
import { Link, useParams } from "react-router"
import { useAccess } from "@/api/hooks"
import type { ChartWidget, Page, StatWidget, TableWidget, Widget } from "@/api/idp"
import { usePage } from "@/api/idpHooks"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { chartFilter } from "@/components/organisms/widgets/ChartWidget"
import { useBound, type WidgetState } from "@/components/organisms/widgets/pageState"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { canSeePage } from "@/lib/access"
import { paths } from "@/lib/routing"

/**
 * What a screen under a Page shows: its table, and the Page's widgets with
 * that table in the place of the stat it lists, if the URL named a stat.
 */
export interface PageTable {
  page: Page
  widget: TableWidget
  widgets: Widget[]
  stat?: StatWidget
  /** The stat or chart the table is of what it counts, whose `trend` goes over it. */
  counted?: StatWidget | ChartWidget
}

/**
 * Loads the Page and its table the URL names (`/p/<page>/<widget>…`), for the
 * screens under a Page, once the user may see it and the table is there. A
 * stat or a chart names the table of what it counts (`statTable`, `chartTable`).
 */
export function PageTableGate({ children }: { children: (t: PageTable) => ReactNode }) {
  const { page: pageName = "", widget: widgetId = "" } = useParams()
  const access = useAccess()
  const page = usePage(pageName)

  if (page.isPending || !access) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-4 w-64" />
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-64" />
      </div>
    )
  }
  if (page.isError) return <ErrorState error={page.error} />
  if (!canSeePage(access, pageName)) {
    return <EmptyState icon="shield" title="This page isn't shared with you" description={`None of your access policies (${access.policies.join(", ") || "none"}) include the page “${pageName}”.`} />
  }
  const widgets: Widget[] = page.data.spec.widgets ?? []
  const found = widgets.find((w): w is TableWidget | StatWidget | ChartWidget => w.id === widgetId && (w.type === "table" || w.type === "stat" || w.type === "chart"))
  if (!found) {
    return (
      <EmptyState
        title={`No table “${widgetId}” on this page`}
        description={`${page.data.spec.title} has no table of that name any more.`}
        action={<Button variant="outline" size="sm" asChild><Link to={paths.page(pageName)}>Back to {page.data.spec.title}</Link></Button>}
      />
    )
  }
  if (found.type === "table") return <>{children({ page: page.data, widget: found, widgets })}</>
  const widget = found.type === "stat" ? statTable(found) : chartTable(found)
  return <>{children({ page: page.data, widget, widgets: widgets.map((w) => (w === found ? widget : w)), stat: found.type === "stat" ? found : undefined, counted: found })}</>
}

/**
 * The table of what a chart counts: its query, under its id, grouped as the
 * chart is, filtered by the group it was opened from, if any (`useChartFilter`).
 */
export function chartTable(chart: ChartWidget): TableWidget {
  return {
    id: chart.id,
    type: "table",
    title: chart.title ?? chart.id,
    description: chart.description,
    colSpan: 12,
    requires: chart.requires,
    query: chart.query,
    groupBy: chart.groupBy,
    filterBy: [chart.id],
    rowClick: "details",
  }
}

/**
 * The chart's group its table was opened from (`?group=`, a bar clicked) as
 * the table's filter, as the chart publishes it when it selects: the
 * screen's default, taken off as any filter and put back by "Reset".
 */
export function useChartFilter(chart: ChartWidget | undefined, group: string | null): Record<string, WidgetState> | undefined {
  return useMemo(() => (chart && group ? { [chart.id]: chartFilter(chart, group) } : undefined), [chart, group])
}

/**
 * The table of what a stat counts: its query, under its id, filtered by its
 * `where` on arrival (`useStatFilter`), a filter taken off as any other.
 */
export function statTable(stat: StatWidget): TableWidget {
  return {
    id: stat.id,
    type: "table",
    title: stat.title ?? stat.id,
    description: stat.description,
    colSpan: 12,
    requires: stat.requires,
    query: stat.query,
    filterBy: [stat.id],
    rowClick: "details",
  }
}

/**
 * The stat's `where` as its table's filter, as the stat publishes it when
 * clicked, bound against the Page (so read under its `PageStateProvider`).
 */
export function useStatFilter(stat: StatWidget | undefined): Record<string, WidgetState> | undefined {
  const { value: where, missing } = useBound(stat?.where)
  const unbound = missing.length > 0
  return useMemo(() => {
    if (!stat || !where?.length || unbound) return undefined
    return { [stat.id]: { value: true, filter: { label: stat.title ?? stat.id, where } } }
  }, [stat, where, unbound])
}

/** The table's name in breadcrumbs: its title, else its resource. */
export const tableLabel = (widget: TableWidget) => widget.title ?? widget.query.resource
