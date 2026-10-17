import { arrayMove } from "@dnd-kit/sortable"
import type { Widget } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { SortableItem, SortableList } from "@/components/molecules/SortableList"
import { cn } from "@/lib/utils"
import { uniqueId, WIDGET_TEMPLATES } from "./widgetTemplates"

/**
 * Editing a grid of widgets (a Page's, a view's tab): each change is a new
 * list, and the selection follows what was added, copied or renamed.
 */
export function widgetEdits(widgets: Widget[], setWidgets: (w: Widget[]) => void, selected: string | undefined, select: (id: string | undefined) => void) {
  const ids = new Set(widgets.map((w) => w.id))
  return {
    replace: (id: string, w: Widget) => {
      setWidgets(widgets.map((x) => (x.id === id ? w : x)))
      if (w.id !== id) select(w.id)
    },
    add: (type: Widget["type"]) => {
      const w = WIDGET_TEMPLATES.find((x) => x.type === type)!.create(uniqueId(type, ids))
      const at = selected && ids.has(selected) ? widgets.findIndex((x) => x.id === selected) + 1 : widgets.length
      setWidgets([...widgets.slice(0, at), w, ...widgets.slice(at)])
      select(w.id)
    },
    move: (from: number, to: number) => {
      if (from === to || from < 0 || to < 0 || to >= widgets.length) return
      setWidgets(arrayMove(widgets, from, to))
    },
    duplicate: (id: string) => {
      const i = widgets.findIndex((w) => w.id === id)
      const copy = { ...structuredClone(widgets[i]), id: uniqueId(id, ids) }
      setWidgets([...widgets.slice(0, i + 1), copy, ...widgets.slice(i + 1)])
      select(copy.id)
    },
    remove: (id: string) => {
      setWidgets(widgets.filter((w) => w.id !== id))
      if (selected === id) select(undefined)
    },
  }
}

/** The widgets to add, a button each. */
export function AddWidgetGrid({ onAdd }: { onAdd: (type: Widget["type"]) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {WIDGET_TEMPLATES.map((t) => (
        <button
          key={t.type}
          type="button"
          onClick={() => onAdd(t.type)}
          title={t.description}
          className="flex flex-col items-start gap-1 rounded-lg border bg-card dark:bg-background p-2 text-left text-xs transition-colors hover:border-primary/50 hover:bg-accent"
        >
          <DynamicIcon name={t.icon} className="size-4 text-muted-foreground" />
          <span className="font-medium">{t.label}</span>
        </button>
      ))}
    </div>
  )
}

/** The widgets in order, dragged to reorder and clicked to select. */
export function WidgetOutline({ widgets, selected, onSelect, onMove }: { widgets: Widget[]; selected: string | undefined; onSelect: (id: string) => void; onMove: (from: number, to: number) => void }) {
  return (
    <SortableList ids={widgets.map((w) => w.id)} onMove={onMove}>
      <div className="flex flex-col gap-0.5">
        {widgets.map((w) => (
          <SortableItem key={w.id} id={w.id} label={`Reorder ${w.id}`}>
            {({ handle, dragging }) => (
              <div className={cn("flex items-center rounded-md pl-0.5 hover:bg-accent", selected === w.id && "bg-accent font-medium", dragging && "bg-card dark:bg-background shadow-lg ring-1 ring-border")}>
                {handle}
                <button type="button" onClick={() => onSelect(w.id)} className="flex min-w-0 flex-1 items-center gap-2 py-1 pr-2 pl-1 text-left text-xs">
                  <DynamicIcon name={WIDGET_TEMPLATES.find((t) => t.type === w.type)?.icon} className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate font-mono">{w.id}</span>
                  <span className="ml-auto text-[10px] text-muted-foreground">{w.colSpan}/12</span>
                </button>
              </div>
            )}
          </SortableItem>
        ))}
      </div>
    </SortableList>
  )
}
