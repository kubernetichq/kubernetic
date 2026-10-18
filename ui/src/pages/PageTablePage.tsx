import type { Page, TableWidget } from "@/api/idp"
import { scopeUses, useScreenScope } from "@/app/scope"
import { PageHeader } from "@/components/molecules/PageHeader"
import { CreateResourceButton } from "@/components/organisms/CreateResourceButton"
import { ViewStudioButton } from "@/components/organisms/ViewStudioButton"
import { DrillProvider } from "@/components/organisms/widgets/drill"
import { PageCanvas } from "@/components/organisms/widgets/PageCanvas"
import { PageStateProvider, useBoundQuery } from "@/components/organisms/widgets/pageState"
import { paths } from "@/lib/routing"
import { PageTableGate, tableLabel } from "./pageTable"

/**
 * One table of a Page, full screen (`/p/<page>/<widget>`): between the Page
 * and an object drilled into from the table, which lead back here.
 */
export function PageTablePage() {
  return <PageTableGate>{(page, widget) => <FullTable page={page} widget={widget} />}</PageTableGate>
}

function FullTable({ page, widget }: { page: Page; widget: TableWidget }) {
  const name = page.metadata.name
  useScreenScope({ uses: scopeUses(widget) })
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={page.spec.icon}
        crumbs={[{ label: page.spec.title, to: paths.page(name) }, { label: tableLabel(widget) }]}
        actions={
          // Its query binds as on the Page: the scope, and filters at their defaults.
          <PageStateProvider widgets={page.spec.widgets ?? []}>
            <TableActions widget={widget} />
          </PageStateProvider>
        }
      />
      <DrillProvider page={name} table={widget.id}>
        <PageCanvas key={`${name}/${widget.id}`} widgets={page.spec.widgets ?? []} only={widget.id} />
      </DrillProvider>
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
