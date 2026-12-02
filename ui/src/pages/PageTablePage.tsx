import { useCallback, useMemo } from "react"
import { useSearchParams } from "react-router"
import { scopeUses, useScreenScope } from "@/app/scope"
import { PageHeader } from "@/components/molecules/PageHeader"
import { TableCountProvider, useTableCount } from "@/components/molecules/tableCount"
import { CardEdgeContext, PAGE_EDGE } from "@/components/molecules/cardEdge"
import { ViewSwitch } from "@/components/molecules/TimeseriesCard"
import { useCreateResource } from "@/components/organisms/CreateResourceButton"
import { useViewStudioItem } from "@/components/organisms/ViewStudioItem"
import { DrillProvider } from "@/components/organisms/widgets/drill"
import { PageCanvas } from "@/components/organisms/widgets/PageCanvas"
import { PageStateProvider, useBoundQuery } from "@/components/organisms/widgets/pageState"
import { TrendCard } from "@/components/organisms/widgets/TrendCard"
import { paths } from "@/lib/routing"
import { PageTableGate, tableLabel, useChartFilter, useStatFilter, type PageTable } from "./pageTable"

/**
 * One table of a Page, full screen (`/p/<page>/<widget>`): between the Page
 * and an object drilled into from the table, which lead back here. A stat's
 * is the table of what it counts, filtered as it counts; a chart's, filtered
 * by the group it was opened from (`?group=`, a bar clicked). A stat's or a
 * chart's with a `trend` switches between the table and the trend full size,
 * to hover (`?view=chart`), by the button beside the table's filters, or
 * right of the chart's title. Neither has a card: each is the screen. A
 * stat whose number is a share of the time (`value: share`, uptime) is about
 * time, not its objects: its screen is the chart alone.
 */
export function PageTablePage() {
  // A chart's table opened from another of its groups starts again from that one.
  const group = useSearchParams()[0].get("group")
  return (
    <PageTableGate>
      {(t) => (
        // Its query binds as on the Page: the scope, and filters at their defaults.
        <PageStateProvider key={group ?? ""} widgets={t.widgets}>
          <FullTable {...t} />
        </PageStateProvider>
      )}
    </PageTableGate>
  )
}

function FullTable({ page, widget, widgets, stat, counted }: PageTable) {
  const name = page.metadata.name
  useScreenScope({ uses: scopeUses(widget) })
  const [params, setParams] = useSearchParams()
  const statFilter = useStatFilter(stat)
  const chartFilter = useChartFilter(counted?.type === "chart" ? counted : undefined, params.get("group"))
  const initial = statFilter ?? chartFilter
  const chartOnly = counted?.type === "stat" && counted.value === "share" && !!counted.trend
  const chart = chartOnly || (!!counted?.trend && params.get("view") === "chart")
  // In place: switching isn't a step back undoes.
  const setChart = useCallback(
    (on: boolean) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev)
          if (on) p.set("view", "chart")
          else p.delete("view")
          return p
        },
        { replace: true },
      ),
    [setParams],
  )
  // Memoized: it goes into the drill context, which the table reads.
  const hasTrend = !!counted?.trend && !chartOnly
  const toChart = useMemo(() => (hasTrend ? <ViewSwitch to="chart" onClick={() => setChart(true)} /> : undefined), [hasTrend, setChart])
  // The table has no card here: how many rows it has goes beside the title, in the top bar, as on a list screen.
  const { count, report } = useTableCount()
  // What its type's list screen offers: its view in the Studio in the title's "…", and creating as the bar's +.
  const { value: query, missing } = useBoundQuery(widget.query)
  const studio = useViewStudioItem(query.group, query.resource)
  const create = useCreateResource({ list: query, namespace: query.namespace, yaml: true, bar: true })
  const creates = !chartOnly && !missing.length
  const menuItems = !chartOnly && ((creates && create.menuItem) || studio)
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={page.spec.icon}
        crumbs={[{ label: page.spec.title, to: paths.page(name) }, { label: tableLabel(widget) }]}
        description={chart ? undefined : widget.description}
        count={chart ? undefined : count}
        menu={menuItems && (
          <>
            {creates && create.menuItem}
            {studio}
          </>
        )}
        actions={creates ? create.button : undefined}
      />
      {creates && create.dialogs}
      {chart ? (
        <TrendCard widget={counted!} height={320} onTable={chartOnly ? undefined : () => setChart(false)} />
      ) : (
        <DrillProvider page={name} table={widget.id} tableActions={toChart}>
          <TableCountProvider value={report}>
            {/* The screen is the table: it runs to the sides and the bottom of the page's card. */}
            <CardEdgeContext.Provider value={PAGE_EDGE}>
              <PageCanvas key={`${name}/${widget.id}`} widgets={widgets} only={widget.id} initial={initial} />
            </CardEdgeContext.Provider>
          </TableCountProvider>
        </DrillProvider>
      )}
    </div>
  )
}
