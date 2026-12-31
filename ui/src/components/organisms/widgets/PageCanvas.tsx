import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core"
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ArrowDown, ArrowUp, Copy, GripVertical, Trash2 } from "lucide-react"
import { useMemo, type CSSProperties, type ReactNode } from "react"
import { useResourceList } from "@/api/hooks"
import type { DetailWidget, Query, TimeseriesWidget, Widget } from "@/api/idp"
import { useServedTypes, useWidgetList } from "@/api/idpHooks"
import type { K8sObject } from "@/api/types"
import { Button } from "@/components/ui/button"
import { getPath } from "@/lib/path"
import { unmetRequirements } from "@/lib/requires"
import { cn } from "@/lib/utils"
import { matchesWhere } from "@/lib/where"
import { useWidthSteps } from "@/lib/widthSteps"
import { columnText } from "../CellValue"
import { DetailsPanelProvider } from "../detailsPanel"
import { itemRows } from "./DetailWidget"
import { PageStateProvider, useBound, useBoundQuery, useTemplateContext, type WidgetState } from "./pageState"
import { useHasSeries, useMonitored } from "./TimeseriesWidget"
import { WidgetRenderer } from "./WidgetRenderer"

export interface CanvasEditing {
  selectedId?: string
  onSelect: (id: string) => void
  onMove: (from: number, to: number) => void
  onRemove: (id: string) => void
  onDuplicate: (id: string) => void
}

/** Elements that keep their own pointer behaviour instead of starting a widget drag. */
const INTERACTIVE = "input, textarea, select, button, a, label, [role=combobox], [role=switch], [role=slider], [contenteditable], .cm-editor"

/**
 * The whole widget box starts a drag, except where the widget itself needs the
 * pointer (inputs, buttons, links, editors): dragging there would steal text
 * selection. The toolbar's grip is a button, but it is the handle, so it drags.
 */
export class CanvasPointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: (...args: Parameters<(typeof PointerSensor.activators)[number]["handler"]>) => {
        const control = (args[0].target as HTMLElement).closest(INTERACTIVE)
        return (!control || control.hasAttribute("data-drag-handle")) && PointerSensor.activators[0].handler(...args)
      },
    },
  ]
}

/** From 48rem of its own width (Tailwind's `@3xl`) the Page is 12 columns, each widget its span of them: `data-wide`. */
const PAGE_STEPS = { wide: 48 } as const
const GRID = "grid grid-cols-1 gap-4 data-wide:grid-cols-12"
/** A widget in the grid: its span once the grid is wide. */
const CELL = "min-w-0 [[data-wide]>&]:[grid-column:var(--span)]"

const span = (n: number): CSSProperties => ({ gridColumn: `span ${Math.min(12, Math.max(1, n))} / span ${Math.min(12, Math.max(1, n))}` })

/**
 * A widget on the Studio canvas: selectable, and sortable by dragging its box
 * (its neighbours make room) or, from the keyboard, its toolbar grip (Space,
 * arrows, Space).
 */
function EditableWidget({ widget: w, index: i, count, editing }: { widget: Widget; index: number; count: number; editing: CanvasEditing }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: w.id })
  const selected = editing.selectedId === w.id
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      className={cn(
        CELL,
        "group/widget relative cursor-grab rounded-xl outline-offset-4 select-none active:cursor-grabbing",
        selected ? "outline-2 outline-primary" : "outline-1 outline-transparent hover:outline-dashed hover:outline-primary/40",
        isDragging && "z-20 bg-card dark:bg-background shadow-xl",
      )}
      // Translate only: scaling would stretch widgets of different spans as they pass each other.
      style={{ "--span": span(w.colSpan).gridColumn, transform: CSS.Translate.toString(transform), transition } as CSSProperties}
      onClickCapture={() => editing.onSelect(w.id)}
    >
      <div
        className={cn(
          "absolute -top-3 left-3 z-10 flex items-center gap-0.5 rounded-md border bg-card dark:bg-background px-1 py-0.5 text-[11px] shadow-sm",
          // Transparent rather than hidden, so Tab still reaches the toolbar and reveals it.
          !selected && !isDragging && "pointer-events-none opacity-0 group-focus-within/widget:pointer-events-auto group-focus-within/widget:opacity-100 group-hover/widget:pointer-events-auto group-hover/widget:opacity-100",
        )}
      >
        <button
          type="button"
          ref={setActivatorNodeRef}
          data-drag-handle
          {...attributes}
          aria-label={`Reorder ${w.id}`}
          title="Drag the widget to reorder"
          className="flex cursor-grab items-center gap-1 rounded px-1 font-mono whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        >
          <GripVertical className="size-3" aria-hidden />
          {w.id}
          <span className="text-muted-foreground/70">· {w.type}</span>
        </button>
        <Button variant="ghost" size="icon-xs" aria-label="Move up" disabled={i === 0} onClick={() => editing.onMove(i, i - 1)}>
          <ArrowUp />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="Move down" disabled={i === count - 1} onClick={() => editing.onMove(i, i + 1)}>
          <ArrowDown />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="Duplicate" onClick={() => editing.onDuplicate(w.id)}>
          <Copy />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="Remove" className="text-destructive" onClick={() => editing.onRemove(w.id)}>
          <Trash2 />
        </Button>
      </div>
      <WidgetRenderer widget={w} />
    </div>
  )
}

/**
 * A `hideWhenForbidden` widget's place on the page: nothing once its list is
 * refused, and nothing until it answers, rather than show and go. The list is
 * the widget's own (the same query, so asked once).
 */
function UnlessForbidden({ query, children }: { query: Query; children: ReactNode }) {
  const { value, missing } = useBoundQuery(query)
  const list = useResourceList(missing.length ? null : value)
  if (!missing.length && (list.isPending || (list.error as { status?: number } | null)?.status === 403)) return null
  return children
}

/** The query whose refusal hides the widget, if it asked to be hidden then. */
const hiddenWhenForbidden = (w: Widget): Query | undefined => (w.hideWhenForbidden && "query" in w ? w.query : undefined)

/** A `hideWhenEmpty` detail widget's place on the page: nothing while its object lists no `rows` (that match its `where`), or has none of its `fields`. */
function UnlessNoDetail({ widget, children }: { widget: DetailWidget; children: ReactNode }) {
  const { value: bound } = useBound(widget.source)
  const { value: where } = useBound(widget.where)
  const value = bound as unknown as K8sObject | undefined
  const shown = widget.rows ? itemRows(getPath(value, widget.rows)).some((row) => matchesWhere(row, where)) : value && widget.fields.some((f) => columnText(f, value))
  return shown ? children : null
}

/** A `hideWhenEmpty` table's place on the page: nothing while its query lists nothing, or its type isn't served. The list is the table's own. */
function UnlessNothingListed({ query, children }: { query: Query; children: ReactNode }) {
  const { value, missing } = useBoundQuery(query)
  const list = useWidgetList(missing.length ? null : value)
  if (list.isError) return (list.error as { status?: number }).status === 404 ? null : children
  return list.data?.items.some((o) => matchesWhere(o, value.where)) ? children : null
}

/** A `hideWhenUnmonitored` chart's place on the page: nothing while no cluster it asks has a Prometheus, nor until the Clusters say. */
function UnlessUnmonitored({ widget, children }: { widget: TimeseriesWidget; children: ReactNode }) {
  return useMonitored(String(useBound(widget.cluster).value ?? ""), widget.source).targets.length ? children : null
}

/** A `hideWhenEmpty` chart's place on the page: nothing until one of its queries returns a series. */
function UnlessNoSeries({ widget, children }: { widget: TimeseriesWidget; children: ReactNode }) {
  return useHasSeries(widget) ? children : null
}

/** A chart's place on the page: nothing where each of its queries has a `when` and none matches, so it has nothing to ask. */
function UnlessNothingAsked({ widget, children }: { widget: TimeseriesWidget; children: ReactNode }) {
  const ctx = useTemplateContext()
  return widget.series.some((s) => matchesWhere(ctx, s.when)) ? children : null
}

/**
 * Lays out a Page's widgets on a 12-column grid and wires their shared state.
 * With `editing`, widgets become selectable and sortable (the Studio canvas);
 * they stay live, so the builder always shows real data. `context` adds values
 * templates can read, e.g. `object` on a View's detail tab. `only`
 * shows one widget full width (a table full screen) with the filters it binds
 * to, the others still holding the state it reads. `initial` is state
 * widgets start at (`PageStateProvider`).
 */
export function PageCanvas({
  widgets: all,
  editing,
  context,
  only,
  initial,
}: {
  widgets: Widget[]
  editing?: CanvasEditing
  context?: Record<string, unknown>
  only?: string
  initial?: Record<string, WidgetState>
}) {
  const sensors = useSensors(useSensor(CanvasPointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const grid = useWidthSteps<HTMLDivElement>(PAGE_STEPS)
  // Widgets for a tool no cluster runs are left out, except while editing, where they must stay reachable.
  // Until the Clusters say, they wait rather than show and go.
  const served = useServedTypes()
  const widgets = useMemo(
    () => (editing ? all : all.filter((w) => !w.requires?.length || (served.settled && !unmetRequirements(w.requires, served).length))),
    [all, editing, served],
  )
  const ids = widgets.map((w) => w.id)
  const shown = useMemo(() => (only ? alone(widgets, only) : widgets), [widgets, only])
  return (
    <PageStateProvider widgets={widgets} context={context} initial={initial}>
      <DetailsPanelProvider>
        {editing ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={({ active, over }) => over && active.id !== over.id && editing.onMove(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))}
          >
            <SortableContext items={ids} strategy={rectSortingStrategy}>
              <div ref={grid} className={GRID}>
                {widgets.map((w, i) => (
                  <EditableWidget key={w.id} widget={w} index={i} count={widgets.length} editing={editing} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        ) : (
          // By the page's own width, not the window's: the sidebar (or the box the demo is mounted in) may leave it far less.
          <div ref={grid} className={GRID}>
            {shown.map((w) => {
              const query = hiddenWhenForbidden(w)
              const cell = (
                <div key={w.id} className={CELL} style={{ "--span": span(w.colSpan).gridColumn } as CSSProperties}>
                  <WidgetRenderer widget={w} />
                </div>
              )
              // A table may ask for both: refused or empty, it isn't there.
              const listed = w.type === "table" && w.hideWhenEmpty ? <UnlessNothingListed key={w.id} query={w.query}>{cell}</UnlessNothingListed> : undefined
              if (query) return <UnlessForbidden key={w.id} query={query}>{listed ?? cell}</UnlessForbidden>
              if (listed) return listed
              if (w.type === "timeseries" && w.hideWhenEmpty) return <UnlessNoSeries key={w.id} widget={w}>{cell}</UnlessNoSeries>
              if (w.type === "timeseries" && w.series.every((s) => s.when?.length)) return <UnlessNothingAsked key={w.id} widget={w}>{cell}</UnlessNothingAsked>
              if (w.type === "timeseries" && w.hideWhenUnmonitored) return <UnlessUnmonitored key={w.id} widget={w}>{cell}</UnlessUnmonitored>
              return w.type === "detail" && w.hideWhenEmpty ? <UnlessNoDetail key={w.id} widget={w}>{cell}</UnlessNoDetail> : cell
            })}
          </div>
        )}
      </DetailsPanelProvider>
    </PageStateProvider>
  )
}

/** Rows tall a table is full screen, at least. */
const FULL_SCREEN_PAGE_SIZE = 50

/**
 * One widget at full width, after the filters it reads (`widgets.<id>.value`).
 * A table's rows open the details panel: no other widget is there to follow a selection.
 */
function alone(widgets: Widget[], id: string): Widget[] {
  const w = widgets.find((x) => x.id === id)
  if (!w) return []
  const spec = JSON.stringify(w)
  const filters = widgets.filter((f) => f.type === "filter" && spec.includes(`widgets.${f.id}.`))
  const full = { ...w, colSpan: 12, ...(w.type === "table" ? { pageSize: Math.max(w.pageSize ?? 10, FULL_SCREEN_PAGE_SIZE), rowClick: "details" } : {}) } as Widget
  return [...filters, full]
}
