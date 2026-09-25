import { ChevronDown, ChevronUp } from "lucide-react"
import { useEffect, useMemo, useRef } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { useAccess, useResourceList } from "@/api/hooks"
import type { Page, TableWidget, Widget } from "@/api/idp"
import { usePage } from "@/api/idpHooks"
import { useScreenScope } from "@/app/scope"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { DetailsPanelProvider } from "@/components/organisms/detailsPanel"
import { ResourceDetail } from "@/components/organisms/ResourceDetail"
import { rememberedRows, type RowRef } from "@/components/organisms/widgets/drill"
import { PageStateProvider, useBoundQuery } from "@/components/organisms/widgets/pageState"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { canSeePage } from "@/lib/access"
import { paths } from "@/lib/routing"
import { matchesWhere } from "@/lib/where"

/**
 * An object drilled into from a Page's table (`/p/<page>/<widget>/<name>`):
 * its type comes from the widget's query, and the breadcrumbs and ↑/↓ lead
 * back to the Page and through the table's other rows.
 */
export function PageObjectPage() {
  const { page: pageName = "", widget: widgetId = "", name = "" } = useParams()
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
  const widget = widgets.find((w): w is TableWidget => w.id === widgetId && w.type === "table")
  if (!widget) {
    return (
      <EmptyState
        title={`No table “${widgetId}” on this page`}
        description={`${page.data.spec.title} has no table of that name any more.`}
        action={<Button variant="outline" size="sm" asChild><Link to={paths.page(pageName)}>Back to {page.data.spec.title}</Link></Button>}
      />
    )
  }
  // Its query binds as on the Page: the scope, and filters at their defaults.
  return (
    <PageStateProvider widgets={widgets}>
      <DrilledObject page={page.data} widget={widget} name={name} />
    </PageStateProvider>
  )
}

function DrilledObject({ page, widget, name }: { page: Page; widget: TableWidget; name: string }) {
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
  const { value: query, missing } = useBoundQuery(widget.query)
  const namespace = params.get("namespace") || undefined
  const cluster = params.get("cluster") || (query.cluster.includes("*") ? undefined : query.cluster)
  const ref = cluster ? { cluster, group: query.group, version: query.version, resource: query.resource, namespace, name } : undefined

  // The scope shows where the object is; picking another goes back to the Page, in it.
  useScreenScope({
    uses: { cluster: true, namespace: !!namespace },
    pinned: { ...(cluster ? { cluster } : {}), ...(namespace ? { namespace } : {}) },
    onChange: () => navigate(paths.page(pageName)),
  })

  const siblings = useSiblings(pageName, widget, missing.length ? null : query)
  const index = siblings.findIndex((r) => r.cluster === cluster && (r.namespace ?? undefined) === namespace && r.name === name)
  // Stepping keeps the open tab, so the same view of each row can be read in turn.
  const go = (r: RowRef | undefined) => {
    if (!r) return
    const to = paths.drill(pageName, widget.id, r)
    navigate(tab ? `${to}&tab=${encodeURIComponent(tab)}` : to, { replace: true })
  }
  const prev = index > 0 ? siblings[index - 1] : undefined
  const next = index >= 0 ? siblings[index + 1] : undefined
  useArrowSteps(() => go(prev), () => go(next))

  const tableLabel = widget.title ?? query.resource
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <PageHeader icon={page.spec.icon} crumbs={[{ label: page.spec.title, to: paths.page(pageName) }, { label: tableLabel, to: paths.page(pageName) }, { label: name }]} />
        </div>
        {index >= 0 && (
          <div className="flex items-center gap-1">
            <StepButton label="Previous item" shortcut="↑" disabled={!prev} onClick={() => go(prev)}>
              <ChevronUp />
            </StepButton>
            <StepButton label="Next item" shortcut="↓" disabled={!next} onClick={() => go(next)}>
              <ChevronDown />
            </StepButton>
            <span className="px-1 text-xs text-muted-foreground tabular-nums">
              {index + 1} of {siblings.length}
            </span>
          </div>
        )}
      </div>
      {ref ? (
        <DetailsPanelProvider>
          <ResourceDetail key={paths.drill(pageName, widget.id, ref)} objRef={ref} tab={tab} onTabChange={setTab} onDeleted={() => navigate(paths.page(pageName))} />
        </DetailsPanelProvider>
      ) : (
        <EmptyState title="Which cluster?" description={`The link names no cluster for ${name}.`} />
      )}
    </div>
  )
}

/**
 * The table's rows, in the order it last showed them (searched, filtered and
 * sorted) when drilled into from it; opened by URL, its query's rows as listed.
 */
function useSiblings(page: string, widget: TableWidget, query: TableWidget["query"] | null): RowRef[] {
  const remembered = rememberedRows(page, widget.id)
  const list = useResourceList(remembered ? null : query)
  return useMemo(
    () =>
      remembered ??
      (list.data?.items ?? []).filter((o) => matchesWhere(o, query?.where)).map((o) => ({ cluster: o.$cluster, namespace: o.metadata.namespace, name: o.metadata.name })),
    [remembered, list.data, query?.where],
  )
}

const editing = (el: Element | null) => !!el?.closest("input,textarea,select,[contenteditable='true'],.cm-editor")
const layered = (el: Element | null) => !!el?.closest("[role='dialog'],[role='alertdialog'],[role='menu'],[role='listbox']")

/** ↑/↓ step through the rows, unless a field, an editor, a menu or a table has the keys. */
function useArrowSteps(onPrev: () => void, onNext: () => void) {
  const latest = useRef({ onPrev, onNext })
  latest.current = { onPrev, onNext }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const active = document.activeElement
      if (editing(active) || layered(active)) return
      e.preventDefault()
      ;(e.key === "ArrowUp" ? latest.current.onPrev : latest.current.onNext)()
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])
}

function StepButton({ label, shortcut, disabled, onClick, children }: { label: string; shortcut: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}
