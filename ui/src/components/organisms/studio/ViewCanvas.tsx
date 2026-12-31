import { closestCenter, DndContext, KeyboardSensor, useSensor, useSensors } from "@dnd-kit/core"
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers"
import { arrayMove, horizontalListSortingStrategy, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable, type SortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ChevronDown, Filter, GripVertical, Plus, X } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import type { ActionSpec, Column, DetailTab, View, ViewSpec, Widget } from "@/api/idp"
import type { ClusterObject, ResourceType, TableColumn, TypeRef } from "@/api/types"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { typeColumns } from "@/lib/columns"
import { displayStatus } from "@/lib/k8s"
import { cn } from "@/lib/utils"
import { VERBATIM } from "@/lib/verbatim"
import { CellValue } from "../CellValue"
import { readsNewest, useNewest } from "../useNewest"
import { useRelated } from "../useRelated"
import { TOPOLOGY_TAB } from "../ResourceDetail"
import { TOPOLOGY_TAB_ID } from "../widgets/OwnershipTopology"
import { CanvasPointerSensor, PageCanvas, type CanvasEditing } from "../widgets/PageCanvas"

/** What of the view is picked on the canvas, for the inspector to edit. */
export type Selection =
  | { kind: "view" }
  /** One of the view's own columns: of `columns` when it replaces the type's, else of `extraColumns`. */
  | { kind: "column"; index: number }
  /** One of the type's own columns, which the view only follows. */
  | { kind: "typeColumn"; header: string }
  | { kind: "field"; index: number }
  | { kind: "action"; index: number }
  | { kind: "tab"; index: number }
  | { kind: "overview" }
  | { kind: "topology" }
  /** A widget of the tab shown (the Overview's, or one of the view's tabs). */
  | { kind: "widget"; id: string }

/** The object's tab the canvas shows: Overview, Topology, or one of the view's own, by index. */
export type ShownTab = "overview" | "topology" | number

/** The view's own columns: those replacing the type's, else those added to them. */
export const ownColumns = (spec: ViewSpec) => (spec.columns ?? spec.extraColumns) ?? []

export function withOwnColumns(spec: ViewSpec, columns: Column[]): ViewSpec {
  return spec.columns ? { ...spec, columns } : { ...spec, extraColumns: columns.length ? columns : undefined }
}

/** The widgets of the tab shown, which the canvas edits in place. */
export function shownWidgets(spec: ViewSpec, shown: ShownTab): Widget[] | undefined {
  if (shown === "overview") return spec.overview ?? []
  const tabs = spec.tabs ?? []
  if (shown === "topology") return tabs.find((t) => t.id === TOPOLOGY_TAB_ID)?.widgets
  return tabs[shown]?.widgets
}

export function withShownWidgets(spec: ViewSpec, shown: ShownTab, widgets: Widget[]): ViewSpec {
  if (shown === "overview") return { ...spec, overview: widgets.length ? widgets : undefined }
  const tabs = spec.tabs ?? []
  const at = shown === "topology" ? tabs.findIndex((t) => t.id === TOPOLOGY_TAB_ID) : shown
  return at < 0 ? spec : { ...spec, tabs: tabs.map((t, i) => (i === at ? { ...t, widgets } : t)) }
}

/** The outline a picked or hovered thing on the canvas gets, as a Page canvas's widgets do. */
const picked = (on: boolean) => (on ? "outline-2 outline-primary" : "outline-1 outline-transparent hover:outline-dashed hover:outline-primary/40")

/**
 * Things dragged in a row or a grid, each by its whole box (but where it takes
 * the pointer itself: an input), or from the keyboard (Space, arrows, Space).
 */
function Sortable({ ids, onMove, strategy, horizontal, children }: { ids: string[]; onMove: (from: string, to: string) => void; strategy: SortingStrategy; horizontal?: boolean; children: ReactNode }) {
  const sensors = useSensors(useSensor(CanvasPointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={horizontal ? [restrictToHorizontalAxis] : undefined} onDragEnd={({ active, over }) => over && active.id !== over.id && onMove(String(active.id), String(over.id))}>
      <SortableContext items={ids} strategy={strategy}>
        {children}
      </SortableContext>
    </DndContext>
  )
}

/** A box of a `Sortable`: clicked, it is picked; dragged, its neighbours make room. */
function Item({ id, label, selected, disabled, onPick, className, children }: { id: string; label: string; selected: boolean; disabled?: boolean; onPick: () => void; className?: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled })
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={label}
      aria-pressed={selected}
      // Translate only: scaling would squash boxes of different sizes as they pass each other.
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onClick={onPick}
      className={cn("group/item relative min-w-0 cursor-grab outline-offset-2 select-none active:cursor-grabbing", picked(selected), isDragging && "z-20 shadow-xl", className)}
    >
      {children}
    </div>
  )
}

/** A small × on a picked or hovered box, which removes it. */
function RemoveButton({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => (e.stopPropagation(), onClick())}
      className={cn("flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 group-hover/item:opacity-100 group-aria-pressed/item:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100", className)}
    >
      <X className="size-3" />
    </button>
  )
}

/** A dashed box that adds one more of what it stands beside. */
function AddBox({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={cn("flex shrink-0 items-center justify-center gap-1 rounded-md border border-dashed text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:bg-accent hover:text-foreground", className)}>
      <Plus className="size-3.5" /> {label}
    </button>
  )
}

/** A heading over a part of the canvas, saying what of the type it is. */
export function CanvasSection({ title, hint, action, children }: { title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <h2 className="text-sm font-semibold">{title}</h2>
          {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

const ROWS = 6

/**
 * The type's list as its screen shows it, its rows live: every column a box
 * of its header over its cells, which drags whole. The view's own columns are
 * picked, moved and removed here; the type's own, which it follows, are
 * picked to customize. Cells are shown, never followed: a link in one would
 * leave the Studio.
 */
export function ListDesign({
  spec,
  onChange,
  type,
  table,
  objects,
  typeRef,
  loading,
  selection,
  onSelect,
}: {
  spec: ViewSpec
  onChange: (s: ViewSpec) => void
  type: ResourceType | undefined
  table: TableColumn[] | undefined
  objects: ClusterObject[]
  typeRef: TypeRef | undefined
  loading: boolean
  selection: Selection
  onSelect: (s: Selection) => void
}) {
  const replacing = !!spec.columns
  const own = ownColumns(spec)
  const columns = useMemo(() => typeColumns({ spec } as View, type, { showCluster: false, table }), [spec, type, table])
  const rows = objects.slice(0, ROWS)
  const setOwn = (next: Column[]) => onChange(withOwnColumns(spec, next))
  const ids = own.map((_, i) => `column-${i}`)
  const move = (from: string, to: string) => {
    const a = ids.indexOf(from)
    const b = ids.indexOf(to)
    if (a < 0 || b < 0) return
    setOwn(arrayMove(own, a, b))
    if (selection.kind === "column" && selection.index === a) onSelect({ kind: "column", index: b })
  }
  const add = () => {
    setOwn([...own, { header: uniqueHeader(columns), path: "metadata.name" }])
    onSelect({ kind: "column", index: own.length })
  }
  const remove = (i: number) => {
    setOwn(own.filter((_, j) => j !== i))
    onSelect({ kind: "view" })
  }
  const setReplacing = (on: boolean) => {
    if (on === replacing) return
    onChange(on ? { ...spec, columns: columns, extraColumns: undefined } : { ...spec, columns: undefined })
    onSelect({ kind: "view" })
  }

  return (
    <CanvasSection
      title="List"
      hint={replacing ? "The view's own columns, in place of what kubectl get prints. Drag to reorder; click to edit." : "What kubectl get prints, with the view's columns added (solid). Drag those to reorder; click a column to edit or customize it."}
      action={
        <ToggleGroup type="single" variant="outline" size="sm" value={replacing ? "own" : "type"} onValueChange={(v) => v && setReplacing(v === "own")}>
          <ToggleGroupItem value="type" className="px-2.5 text-xs" title="Follow the type's columns (preferred), adding what the server can't print">
            Type's + added
          </ToggleGroupItem>
          <ToggleGroupItem value="own" className="px-2.5 text-xs" title="Replace the type's columns with the view's own: they no longer follow the type">
            Own columns
          </ToggleGroupItem>
        </ToggleGroup>
      }
    >
      <div className="overflow-x-auto rounded-xl border bg-card p-1.5">
        <Sortable ids={ids} onMove={move} strategy={horizontalListSortingStrategy} horizontal>
          <div className="flex w-max min-w-full gap-1">
            {columns.map((c, i) => {
              const at = own.indexOf(c)
              const cells = (
                <>
                  {rows.map((o) => (
                    <div key={`${o.$cluster}/${o.metadata.namespace}/${o.metadata.name}`} className="pointer-events-none flex h-9 items-center border-t px-2 text-xs">
                      <div className="min-w-0 truncate">{typeRef ? <CellValue column={c} obj={o} type={typeRef} /> : null}</div>
                    </div>
                  ))}
                  {!rows.length && <EmptyCells loading={loading} />}
                </>
              )
              if (at < 0) {
                const on = selection.kind === "typeColumn" && selection.header === c.header
                return (
                  // Not a <button>: its cells may hold links.
                  <div
                    key={`type-${i}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelect({ kind: "typeColumn", header: c.header })}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect({ kind: "typeColumn", header: c.header }))}
                    aria-pressed={on}
                    title="The type's own column: click to customize it"
                    className={cn("flex max-w-64 min-w-20 cursor-pointer flex-col rounded-md text-left outline-offset-2", picked(on))}
                  >
                    <ColumnHeader column={c} muted />
                    {cells}
                  </div>
                )
              }
              return (
                <Item key={ids[at]} id={ids[at]} label={`Column ${c.header}`} selected={selection.kind === "column" && selection.index === at} onPick={() => onSelect({ kind: "column", index: at })} className="flex max-w-64 min-w-20 flex-col rounded-md bg-primary/[0.04] ring-1 ring-primary/20 ring-inset">
                  <ColumnHeader column={c} remove={<RemoveButton label={`Remove column ${c.header}`} onClick={() => remove(at)} />} />
                  {cells}
                </Item>
              )
            })}
            <AddBox label="Column" onClick={add} className="min-w-24 self-stretch" />
          </div>
        </Sortable>
      </div>
    </CanvasSection>
  )
}

function ColumnHeader({ column: c, muted, remove }: { column: Column; muted?: boolean; remove?: ReactNode }) {
  return (
    <div className={cn("flex h-8 items-center gap-1 px-2 text-xs font-medium whitespace-nowrap", muted ? "text-muted-foreground" : "text-foreground")}>
      {!muted && <GripVertical className="size-3 shrink-0 text-muted-foreground" aria-hidden />}
      <span className="truncate">{c.header || "Untitled"}</span>
      {!!c.priority && <span className="shrink-0 rounded bg-muted px-1 text-[9px] font-normal text-muted-foreground" title="Optional: off until turned on from the columns menu">optional</span>}
      {!!c.filterDefault?.length && <Filter className="size-3 shrink-0 text-muted-foreground" aria-label="Filtered at first" />}
      {muted ? <span className="ml-auto shrink-0 pl-1 text-[9px] font-normal text-muted-foreground/70">type</span> : <span className="ml-auto flex pl-1">{remove}</span>}
    </div>
  )
}

function EmptyCells({ loading }: { loading: boolean }) {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex h-9 items-center border-t px-2">
          {loading ? <Skeleton className="h-3 w-16" /> : <span className="h-2 w-12 rounded bg-muted" />}
        </div>
      ))}
    </>
  )
}

/** A header no column of `columns` has yet. */
function uniqueHeader(columns: Column[], base = "Column") {
  const taken = new Set(columns.map((c) => c.header))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`
}

/** Where what was at `i` is once `arrayMove` has moved `from` to `to`. */
function movedIndex(i: number, from: number, to: number) {
  if (i === from) return to
  if (from < to && i > from && i <= to) return i - 1
  if (from > to && i >= to && i < from) return i + 1
  return i
}

/** A new action, of a name no other has: a harmless one to start from. */
export function newAction(actions: ActionSpec[]): ActionSpec {
  const names = new Set(actions.map((a) => a.name))
  let name = "action"
  for (let n = 2; names.has(name); n++) name = `action-${n}`
  return { name, label: "New action", icon: "play", confirm: "Annotate {{object.metadata.name}}?", patch: { metadata: { annotations: { "example.com/touched-at": "{{now}}" } } } }
}

/** The tabs every object has, which no view changes: shown in their place, never picked. */
const FIXED_BEFORE_AFTER = ["Metadata"]
const FIXED_END = ["YAML", "Events"]

/**
 * An object of the type as its screen shows it: its header with the view's
 * actions, its tabs, and the tab shown, every part the view says picked,
 * moved and removed in place, on a live object (`sample`).
 */
export function ObjectDesign({
  spec,
  onChange,
  sample,
  typeRef,
  kind,
  icon,
  shown,
  onShow,
  selection,
  onSelect,
  editing,
  onAddTab,
  noSample,
}: {
  spec: ViewSpec
  onChange: (s: ViewSpec) => void
  sample: ClusterObject | undefined
  typeRef: TypeRef | undefined
  kind: string
  icon: string
  shown: ShownTab
  onShow: (t: ShownTab) => void
  selection: Selection
  onSelect: (s: Selection) => void
  /** Editing the widgets of the tab shown. */
  editing: CanvasEditing
  onAddTab: () => void
  /** What to say where there's no object to show it on. */
  noSample: ReactNode
}) {
  // With what the view reads beside it, as its page shows it.
  const related = useRelated(sample, spec.related)
  const alone = useMemo(() => (related ? [related] : undefined), [related])
  const shownObject = useNewest(alone, { cluster: sample?.$cluster ?? "", namespace: sample?.metadata.namespace }, readsNewest(spec.summary) ? spec.newest : undefined)?.[0]
  const context = useMemo(() => ({ object: shownObject }), [shownObject])
  const widgets = shownWidgets(spec, shown)
  return (
    <CanvasSection title="Object" hint="Its page, on the object picked under Preview with. Drag actions, tabs, fields and widgets; click one to edit it.">
      <div className="@container flex flex-col gap-4 rounded-xl border bg-sidebar p-4">
        <ObjectHeader spec={spec} onChange={onChange} sample={sample} kind={kind} icon={icon} selection={selection} onSelect={onSelect} />
        <TabStrip spec={spec} onChange={onChange} shown={shown} onShow={onShow} selection={selection} onSelect={onSelect} onAdd={onAddTab} />
        {!sample ? (
          noSample
        ) : shown === "overview" ? (
          <div className="flex flex-col gap-4">
            <SummaryDesign spec={spec} onChange={onChange} sample={shownObject!} typeRef={typeRef} selection={selection} onSelect={onSelect} />
            <WidgetsDesign widgets={widgets ?? []} context={context} editing={editing} empty="Widgets under the summary (a Node's pods): add one from the left." />
            {Array.isArray(sample.status?.conditions) && <FixedCard title="Conditions" hint="Every object with conditions lists them here." />}
          </div>
        ) : shown === "topology" && !widgets ? (
          <div className="flex flex-col gap-2">
            <p className="text-[11px] text-muted-foreground">Every object's own: what manages it and what it manages, following ownerReferences and what Topology (right) says.</p>
            <PageCanvas widgets={TOPOLOGY_TAB.widgets} context={context} />
          </div>
        ) : (
          <WidgetsDesign widgets={widgets ?? []} context={context} editing={editing} empty="Empty tab. Add a widget from the left." />
        )}
      </div>
    </CanvasSection>
  )
}

function ObjectHeader({ spec, onChange, sample, kind, icon, selection, onSelect }: { spec: ViewSpec; onChange: (s: ViewSpec) => void; sample: ClusterObject | undefined; kind: string; icon: string; selection: Selection; onSelect: (s: Selection) => void }) {
  const actions = spec.actions ?? []
  const set = (next: ActionSpec[]) => onChange({ ...spec, actions: next.length ? next : undefined })
  const ids = actions.map((_, i) => `action-${i}`)
  const move = (from: string, to: string) => {
    const a = ids.indexOf(from)
    const b = ids.indexOf(to)
    if (a < 0 || b < 0) return
    set(arrayMove(actions, a, b))
    if (selection.kind === "action" && selection.index === a) onSelect({ kind: "action", index: b })
  }
  const status = displayStatus(sample)
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={() => onSelect({ kind: "view" })} title="The view's settings: its type and icon" className={cn("flex min-w-0 items-center gap-3 rounded-md p-1 text-left outline-offset-2", picked(selection.kind === "view"))}>
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
          <DynamicIcon name={icon} className="size-5" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-[11px] text-muted-foreground">{kind}</span>
          <span className="truncate text-sm font-semibold">{sample?.metadata.name ?? "name"}</span>
        </span>
      </button>
      {status && <StatusBadge value={status} />}
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Sortable ids={ids} onMove={move} strategy={horizontalListSortingStrategy} horizontal>
          {actions.map((a, i) => (
            <Item key={ids[i]} id={ids[i]} label={`Action ${a.label}`} selected={selection.kind === "action" && selection.index === i} onPick={() => onSelect({ kind: "action", index: i })} className="rounded-md">
              <span className={cn("inline-flex h-7 items-center gap-1.5 rounded-md border bg-card px-2.5 text-xs font-medium shadow-xs dark:bg-background", a.destructive && "text-destructive")}>
                <DynamicIcon name={a.icon ?? "play"} className="size-3.5" />
                {a.label || a.name}
                {!!a.when?.length && <Filter className="size-3 text-muted-foreground" aria-label="Offered only when the object matches" />}
                {a.key && <kbd className="rounded border px-1 font-mono text-[10px] text-muted-foreground">{a.key.toUpperCase()}</kbd>}
                <RemoveButton
                  label={`Remove action ${a.label}`}
                  onClick={() => {
                    set(actions.filter((_, j) => j !== i))
                    onSelect({ kind: "view" })
                  }}
                  className="-mr-1"
                />
              </span>
            </Item>
          ))}
        </Sortable>
        <AddBox
          label="Action"
          className="h-7 px-2"
          onClick={() => {
            set([...actions, newAction(actions)])
            onSelect({ kind: "action", index: actions.length })
          }}
        />
        {/* Every object's own, after the view's: shown for where they stand, never picked. */}
        <span className="inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs text-muted-foreground opacity-60" title="Every object's own: Edit, and the menu with Delete">
          Edit <ChevronDown className="size-3" />
        </span>
      </div>
    </div>
  )
}

/**
 * The object's tabs in the order its screen has them: the view's placed first,
 * Overview, Topology, every object's own, the view's placed after Overview. The view's are dragged
 * (to the other side of Overview too), renamed by double-clicking, and added.
 */
function TabStrip({ spec, onChange, shown, onShow, selection, onSelect, onAdd }: { spec: ViewSpec; onChange: (s: ViewSpec) => void; shown: ShownTab; onShow: (t: ShownTab) => void; selection: Selection; onSelect: (s: Selection) => void; onAdd: () => void }) {
  const tabs = spec.tabs ?? []
  const [renaming, setRenaming] = useState<number>()
  const setTabs = (next: DetailTab[]) => onChange({ ...spec, tabs: next.length ? next : undefined })
  const isTopology = (t: DetailTab) => t.id === TOPOLOGY_TAB_ID
  const after = (t: DetailTab) => t.placement === "afterOverview"
  const first = tabs.flatMap((t, i) => (!isTopology(t) && !after(t) ? [i] : []))
  const later = tabs.flatMap((t, i) => (!isTopology(t) && after(t) ? [i] : []))
  const topology = tabs.findIndex(isTopology)
  // Overview takes a tab dropped on it, which moves it to its other side.
  const ids = [...first.map((i) => `tab-${i}`), OVERVIEW_DROP, ...later.map((i) => `tab-${i}`)]
  const move = (from: string, to: string) => {
    const a = Number(from.slice(4))
    if (to === OVERVIEW_DROP) {
      setTabs(tabs.map((t, i) => (i === a ? { ...t, placement: after(t) ? undefined : "afterOverview" } : t)))
      return
    }
    const b = Number(to.slice(4))
    // Dropped on the other side of Overview, it is placed there.
    const placement = tabs[b].placement === "afterOverview" ? "afterOverview" : undefined
    setTabs(arrayMove(tabs.map((t, i) => (i === a ? { ...t, placement } : t)), a, b))
    if (typeof shown === "number") onShow(movedIndex(shown, a, b))
    if (selection.kind === "tab") onSelect({ kind: "tab", index: movedIndex(selection.index, a, b) })
  }
  const own = (i: number, sortable = true) => {
    const t = tabs[i]
    const on = shown === i || (isTopology(t) && shown === "topology")
    const label =
      renaming === i ? (
        <input
          {...VERBATIM}
          autoFocus
          defaultValue={t.label}
          aria-label="Tab label"
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => {
            setTabs(tabs.map((x, j) => (j === i ? { ...x, label: e.target.value || x.label } : x)))
            setRenaming(undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur()
            if (e.key === "Escape") (e.stopPropagation(), setRenaming(undefined))
          }}
          className="w-24 rounded border bg-background px-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : (
        <span onDoubleClick={() => setRenaming(i)} title="Double-click to rename" className="truncate">
          {t.label}
        </span>
      )
    return (
      <Item
        key={`tab-${i}`}
        id={`tab-${i}`}
        label={`Tab ${t.label}`}
        disabled={!sortable || renaming === i}
        selected={selection.kind === "tab" && selection.index === i}
        onPick={() => {
          onShow(isTopology(t) ? "topology" : i)
          onSelect({ kind: "tab", index: i })
        }}
        className="rounded-md"
      >
        <span className={cn("flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-medium", on ? "bg-muted text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
          {label}
          <RemoveButton
            label={`Remove tab ${t.label}`}
            onClick={() => {
              setTabs(tabs.filter((_, j) => j !== i))
              onShow("overview")
              onSelect({ kind: "overview" })
            }}
            className="-mr-1"
          />
        </span>
      </Item>
    )
  }
  const fixed = (label: string, show?: ShownTab, pick?: Selection) => (
    <button
      key={label}
      type="button"
      disabled={show === undefined}
      onClick={() => show !== undefined && (onShow(show), pick && onSelect(pick))}
      title={show === undefined ? "Every object's own: not part of the view" : undefined}
      className={cn(
        "flex h-7 shrink-0 items-center rounded-md px-2.5 text-xs font-medium outline-offset-2",
        show === undefined ? "cursor-default text-muted-foreground/50" : shown === show ? "bg-muted text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
        pick && picked(selection.kind === pick.kind),
      )}
    >
      {label}
    </button>
  )
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/40 p-1">
      <Sortable ids={ids} onMove={move} strategy={horizontalListSortingStrategy} horizontal>
        {first.map((i) => own(i))}
        <DropOnly id={OVERVIEW_DROP}>{fixed("Overview", "overview", { kind: "overview" })}</DropOnly>
        {topology >= 0 ? own(topology, false) : fixed("Topology", "topology", { kind: "topology" })}
        {FIXED_BEFORE_AFTER.map((l) => fixed(l))}
        {later.map((i) => own(i))}
      </Sortable>
      {FIXED_END.map((l) => fixed(l))}
      <AddBox label="Tab" onClick={onAdd} className="h-7 px-2" />
    </div>
  )
}

const OVERVIEW_DROP = "overview"

/** A place in a `Sortable` that takes what is dropped on it, never dragged itself, nor making room. */
function DropOnly({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useSortable({ id, disabled: { draggable: true, droppable: false } })
  return (
    <div ref={setNodeRef} className={cn("rounded-md", isOver && "ring-2 ring-primary/60")}>
      {children}
    </div>
  )
}

/** The Overview's summary: a box per field, its value the object's, dragged to reorder. */
function SummaryDesign({ spec, onChange, sample, typeRef, selection, onSelect }: { spec: ViewSpec; onChange: (s: ViewSpec) => void; sample: ClusterObject; typeRef: TypeRef | undefined; selection: Selection; onSelect: (s: Selection) => void }) {
  const fields = spec.summary ?? []
  const set = (next: Column[]) => onChange({ ...spec, summary: next.length ? next : undefined })
  const ids = fields.map((_, i) => `field-${i}`)
  const move = (from: string, to: string) => {
    const a = ids.indexOf(from)
    const b = ids.indexOf(to)
    if (a < 0 || b < 0) return
    set(arrayMove(fields, a, b))
    if (selection.kind === "field" && selection.index === a) onSelect({ kind: "field", index: b })
  }
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card px-3 py-3">
      <h3 className="px-1 text-sm font-semibold">Summary</h3>
      <Sortable ids={ids} onMove={move} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-1 gap-1.5 @xl:grid-cols-2 @4xl:grid-cols-3">
          {fields.map((c, i) => (
            <Item key={ids[i]} id={ids[i]} label={`Field ${c.header}`} selected={selection.kind === "field" && selection.index === i} onPick={() => onSelect({ kind: "field", index: i })} className="rounded-md">
              <div className="flex min-h-12 flex-col justify-center gap-0.5 rounded-md bg-primary/[0.04] px-2 py-1.5 ring-1 ring-primary/20 ring-inset">
                <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <GripVertical className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{c.header || "Untitled"}</span>
                  <RemoveButton label={`Remove field ${c.header}`} onClick={() => (set(fields.filter((_, j) => j !== i)), onSelect({ kind: "overview" }))} className="ml-auto" />
                </div>
                <div className="pointer-events-none min-w-0 truncate pl-4 text-sm">{typeRef ? <CellValue column={c} obj={sample} type={typeRef} /> : "—"}</div>
              </div>
            </Item>
          ))}
          <AddBox
            label="Field"
            className="min-h-12"
            onClick={() => {
              set([...fields, { header: uniqueHeader(fields, "Field"), path: "metadata.name" }])
              onSelect({ kind: "field", index: fields.length })
            }}
          />
        </div>
      </Sortable>
      <p className="px-1 text-[11px] text-muted-foreground">
        Then what every object has: {fields.length ? "" : "its status, "}cluster, namespace, API version, created, UID, resource version.
      </p>
    </section>
  )
}

/** The widgets of the tab shown, on the Page canvas: picked, dragged, copied and removed there. */
function WidgetsDesign({ widgets, context, editing, empty }: { widgets: Widget[]; context: Record<string, unknown>; editing: CanvasEditing; empty: string }) {
  if (!widgets.length) return <p className="rounded-xl border border-dashed py-10 text-center text-xs text-muted-foreground">{empty}</p>
  return (
    <div className="pt-3">
      <PageCanvas widgets={widgets} context={context} editing={editing} />
    </div>
  )
}

function FixedCard({ title, hint }: { title: string; hint: string }) {
  return (
    <section className="flex flex-col gap-1 rounded-xl border border-dashed px-4 py-3 opacity-60">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </section>
  )
}
