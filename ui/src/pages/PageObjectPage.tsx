import { useMemo } from "react"
import { useNavigate, useParams, useSearchParams } from "react-router"
import { useDiscovery } from "@/api/hooks"
import { useAnyResourceList } from "@/api/idpHooks"
import type { Page, StatWidget, TableWidget, Where } from "@/api/idp"
import { useScreenScope } from "@/app/scope"
import { EmptyState } from "@/components/atoms/EmptyState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { RowSteps, useArrowSteps } from "@/components/molecules/RowSteps"
import { DetailsPanelProvider } from "@/components/organisms/detailsPanel"
import { ResourceDetail } from "@/components/organisms/ResourceDetail"
import { rememberedRows, TABLE_KEY, type RowRef } from "@/components/organisms/widgets/drill"
import { PageStateProvider, useBoundQuery, useTableCase } from "@/components/organisms/widgets/pageState"
import { Skeleton } from "@/components/ui/skeleton"
import { isAnyResource, typesOf } from "@/lib/anyType"
import { rowRefOf } from "@/lib/listRows"
import { paths } from "@/lib/routing"
import { useKeyShortcut } from "@/lib/useKeyShortcut"
import { matchesWhere } from "@/lib/where"
import { PageTableGate, tableLabel, useStatFilter } from "./pageTable"

/**
 * An object drilled into from a Page's table (`/p/<page>/<widget>/<name>`):
 * its type comes from the widget's query, and the breadcrumbs and ↑/↓ lead
 * back to the Page and its table, and through the table's other rows.
 */
export function PageObjectPage() {
  const { name = "" } = useParams()
  // Its query binds as on the Page: the scope, and filters at their defaults.
  return (
    <PageTableGate>
      {({ page, widget, widgets, stat }) => (
        <PageStateProvider widgets={widgets}>
          <DrilledObject page={page} widget={widget} stat={stat} name={name} />
        </PageStateProvider>
      )}
    </PageTableGate>
  )
}

function DrilledObject({ page, widget, stat, name }: { page: Page; widget: TableWidget; stat?: StatWidget; name: string }) {
  const navigate = useNavigate()
  const pageName = page.metadata.name
  const [params, setParams] = useSearchParams()
  const tab = params.get("tab") ?? undefined
  const setTab = (next: string) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        p.set("tab", next)
        return p
      },
      { replace: true },
    )
  const { value: query, missing } = useBoundQuery(useTableCase(widget).query)
  const namespace = params.get("namespace") || undefined
  const cluster = params.get("cluster") || (query.cluster.includes("*") ? undefined : query.cluster)
  // Where the table is of every type of a group, the link names the kind.
  const any = isAnyResource(query)
  const kind = (any && params.get("kind")) || undefined
  const discovery = useDiscovery(any ? cluster : undefined)
  const type = any ? typesOf(query, discovery.data).find((t) => t.kind === kind) : query
  const ref = cluster && type ? { cluster, group: type.group, version: type.version, resource: type.resource, namespace, name } : undefined

  // The scope shows where the object is, and nothing else can be picked.
  useScreenScope({
    uses: { cluster: true, namespace: !!namespace },
    pinned: { ...(cluster ? { cluster } : {}), ...(namespace ? { namespace } : {}) },
    locked: true,
  })

  const statWhere = useStatFilter(stat)?.[widget.id]?.filter?.where
  const siblings = useSiblings(pageName, widget, missing.length ? null : query, statWhere)
  const index = siblings.findIndex((r) => r.cluster === cluster && (r.namespace ?? undefined) === namespace && r.name === name && r.kind === kind)
  // Stepping keeps the open tab, so the same view of each row can be read in turn.
  const go = (r: RowRef | undefined) => {
    if (!r) return
    const to = paths.drill(pageName, widget.id, r)
    navigate(tab ? `${to}&tab=${encodeURIComponent(tab)}` : to, { replace: true })
  }
  const prev = index > 0 ? siblings[index - 1] : undefined
  const next = index >= 0 ? siblings[index + 1] : undefined
  useArrowSteps(() => go(prev), () => go(next))
  useKeyShortcut(TABLE_KEY, () => navigate(paths.pageTable(pageName, widget.id)))

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        icon={page.spec.icon}
        crumbs={[{ label: page.spec.title, to: paths.page(pageName) }, { label: tableLabel(widget), to: paths.pageTable(pageName, widget.id) }, { label: name }]}
        actions={index >= 0 && <RowSteps index={index} count={siblings.length} onPrev={prev && (() => go(prev))} onNext={next && (() => go(next))} />}
      />
      {ref ? (
        <DetailsPanelProvider>
          <ResourceDetail key={paths.drill(pageName, widget.id, ref)} objRef={ref} tab={tab} onTabChange={setTab} onDeleted={() => navigate(paths.pageTable(pageName, widget.id))} />
        </DetailsPanelProvider>
      ) : cluster && any && discovery.isPending ? (
        <Skeleton className="h-64" />
      ) : cluster && any ? (
        <EmptyState icon="package" title="Not installed" description={`${cluster} serves no ${kind ?? "such kind"} in ${query.group}.`} />
      ) : (
        <EmptyState title="Which cluster?" description={`The link names no cluster for ${name}.`} />
      )}
    </div>
  )
}

/**
 * The table's rows, in the order it last showed them (searched, filtered and
 * sorted) when drilled into from it; opened by URL, its query's rows as listed
 * (a stat's, those it counts: `where`).
 */
function useSiblings(page: string, widget: TableWidget, query: TableWidget["query"] | null, where?: Where[]): RowRef[] {
  const remembered = rememberedRows(page, widget.id)
  const list = useAnyResourceList(remembered ? null : query)
  return useMemo(
    () =>
      remembered ??
      (list.data?.items ?? [])
        .filter((o) => matchesWhere(o, query?.where) && matchesWhere(o, where))
        .map((o) => rowRefOf(o, !!query && isAnyResource(query))),
    [remembered, list.data, query?.where, where],
  )
}
