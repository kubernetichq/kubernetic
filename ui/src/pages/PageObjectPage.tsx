import { ChevronDown, ChevronUp } from "lucide-react"
import { useEffect, useMemo, useRef } from "react"
import { useNavigate, useParams, useSearchParams } from "react-router"
import { useResourceList } from "@/api/hooks"
import type { Page, TableWidget } from "@/api/idp"
import { useScreenScope } from "@/app/scope"
import { EmptyState } from "@/components/atoms/EmptyState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { DetailsPanelProvider } from "@/components/organisms/detailsPanel"
import { ResourceDetail } from "@/components/organisms/ResourceDetail"
import { rememberedRows, TABLE_KEY, type RowRef } from "@/components/organisms/widgets/drill"
import { PageStateProvider, useBoundQuery } from "@/components/organisms/widgets/pageState"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { paths } from "@/lib/routing"
import { useKeyShortcut } from "@/lib/useKeyShortcut"
import { matchesWhere } from "@/lib/where"
import { PageTableGate, tableLabel } from "./pageTable"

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
      {(page, widget) => (
        <PageStateProvider widgets={page.spec.widgets ?? []}>
          <DrilledObject page={page} widget={widget} name={name} />
        </PageStateProvider>
      )}
    </PageTableGate>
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

  // The scope shows where the object is; picking another goes back to the table, in it.
  useScreenScope({
    uses: { cluster: true, namespace: !!namespace },
    pinned: { ...(cluster ? { cluster } : {}), ...(namespace ? { namespace } : {}) },
    onChange: () => navigate(paths.pageTable(pageName, widget.id)),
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
  useKeyShortcut(TABLE_KEY, () => navigate(paths.pageTable(pageName, widget.id)))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <PageHeader icon={page.spec.icon} crumbs={[{ label: page.spec.title, to: paths.page(pageName) }, { label: tableLabel(widget), to: paths.pageTable(pageName, widget.id) }, { label: name }]} />
        </div>
        {index >= 0 && (
          // Taller than the breadcrumbs, but kept from pushing them down: they sit where every screen has them.
          <div className="-my-2 flex items-center gap-1">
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
          <ResourceDetail key={paths.drill(pageName, widget.id, ref)} objRef={ref} tab={tab} onTabChange={setTab} onDeleted={() => navigate(paths.pageTable(pageName, widget.id))} />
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
