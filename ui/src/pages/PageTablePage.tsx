import { useSearchParams } from "react-router"
import type { TableWidget } from "@/api/idp"
import { scopeUses, useScreenScope } from "@/app/scope"
import { PageHeader } from "@/components/molecules/PageHeader"
import { CreateResourceButton } from "@/components/organisms/CreateResourceButton"
import { ViewStudioButton } from "@/components/organisms/ViewStudioButton"
import { DrillProvider } from "@/components/organisms/widgets/drill"
import { PageCanvas } from "@/components/organisms/widgets/PageCanvas"
import { PageStateProvider, useBoundQuery } from "@/components/organisms/widgets/pageState"
import { TrendCard } from "@/components/organisms/widgets/TrendCard"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { paths } from "@/lib/routing"
import { PageTableGate, tableLabel, useStatFilter, type PageTable } from "./pageTable"

/**
 * One table of a Page, full screen (`/p/<page>/<widget>`): between the Page
 * and an object drilled into from the table, which lead back here. A stat's
 * is the table of what it counts, filtered as it counts. A stat's or a
 * chart's with a `trend` has two tabs, the table and the trend full size to
 * hover ("Over time", `?tab=trend`), one at a time.
 */
export function PageTablePage() {
  return (
    <PageTableGate>
      {(t) => (
        // Its query binds as on the Page: the scope, and filters at their defaults.
        <PageStateProvider widgets={t.widgets}>
          <FullTable {...t} />
        </PageStateProvider>
      )}
    </PageTableGate>
  )
}

function FullTable({ page, widget, widgets, stat, counted }: PageTable) {
  const name = page.metadata.name
  useScreenScope({ uses: scopeUses(widget) })
  const initial = useStatFilter(stat)
  const [params, setParams] = useSearchParams()
  const tab = params.get("tab") === "trend" ? "trend" : "table"
  // In place: switching isn't a step back undoes.
  const setTab = (next: string) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        if (next === "trend") p.set("tab", next)
        else p.delete("tab")
        return p
      },
      { replace: true },
    )
  const table = (
    <DrillProvider page={name} table={widget.id}>
      <PageCanvas key={`${name}/${widget.id}`} widgets={widgets} only={widget.id} initial={initial} />
    </DrillProvider>
  )
  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={page.spec.icon} crumbs={[{ label: page.spec.title, to: paths.page(name) }, { label: tableLabel(widget) }]} actions={<TableActions widget={widget} />} />
      {counted?.trend ? (
        <Tabs value={tab} onValueChange={setTab} className="gap-4">
          <TabsList>
            <TabsTrigger value="table">Table</TabsTrigger>
            <TabsTrigger value="trend">Over time</TabsTrigger>
          </TabsList>
          <TabsContent value="table">{table}</TabsContent>
          <TabsContent value="trend">
            <TrendCard widget={counted} height={320} />
          </TabsContent>
        </Tabs>
      ) : (
        table
      )}
    </div>
  )
}

/** What a list screen offers for its type: its view in the Studio, and "New". */
function TableActions({ widget }: { widget: TableWidget }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  return (
    <>
      <ViewStudioButton group={query.group} resource={query.resource} />
      {!missing.length && <CreateResourceButton list={query} namespace={query.namespace} yaml />}
    </>
  )
}
