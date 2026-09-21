import { ArrowDown, ArrowUp, Copy, GripVertical, Trash2 } from "lucide-react"
import { useState, type CSSProperties } from "react"
import type { Widget } from "@/api/idp"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { DetailsPanelProvider } from "../detailsPanel"
import { PageStateProvider } from "./pageState"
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

const span = (n: number): CSSProperties => ({ gridColumn: `span ${Math.min(12, Math.max(1, n))} / span ${Math.min(12, Math.max(1, n))}` })

/**
 * Lays out a Page's widgets on a 12-column grid and wires their shared state.
 * With `editing`, widgets become selectable and draggable (the Studio canvas);
 * they stay live, so the builder always shows real data. `context` adds values
 * templates can read, e.g. `object` on a ResourceView's detail tab.
 */
export function PageCanvas({ widgets, editing, context }: { widgets: Widget[]; editing?: CanvasEditing; context?: Record<string, unknown> }) {
  const [dragFrom, setDragFrom] = useState<number>()
  const [dragOver, setDragOver] = useState<number>()
  return (
    <PageStateProvider widgets={widgets} context={context}>
      <DetailsPanelProvider>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          {widgets.map((w, i) => {
            if (!editing) {
              return (
                <div key={w.id} className="min-w-0 md:[grid-column:var(--span)]" style={{ "--span": span(w.colSpan).gridColumn } as CSSProperties}>
                  <WidgetRenderer widget={w} />
                </div>
              )
            }
            const selected = editing.selectedId === w.id
            return (
              <div
                key={w.id}
                className={cn(
                  "group/widget relative min-w-0 cursor-grab rounded-xl outline-offset-4 select-none active:cursor-grabbing md:[grid-column:var(--span)]",
                  dragFrom === i && "opacity-40",
                  selected ? "outline-2 outline-primary" : "outline-1 outline-transparent hover:outline-dashed hover:outline-primary/40",
                  dragOver === i && dragFrom !== i && "outline-2 outline-dashed outline-primary",
                )}
                style={{ "--span": span(w.colSpan).gridColumn } as CSSProperties}
                onClickCapture={() => editing.onSelect(w.id)}
                // The whole box is the drag handle, except where the widget itself needs the pointer
                // (inputs, buttons, links, editors) — dragging there would steal text selection.
                onPointerDown={(e) => {
                  e.currentTarget.draggable = !(e.target as HTMLElement).closest(INTERACTIVE)
                }}
                onDragStart={(e) => {
                  setDragFrom(i)
                  e.dataTransfer.effectAllowed = "move"
                  e.dataTransfer.setData("text/plain", w.id)
                }}
                onDragEnd={(e) => {
                  e.currentTarget.draggable = false
                  setDragFrom(undefined)
                  setDragOver(undefined)
                }}
                onDragOver={(e) => {
                  if (dragFrom === undefined) return
                  e.preventDefault()
                  setDragOver(i)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  if (dragFrom !== undefined && dragFrom !== i) editing.onMove(dragFrom, i)
                  setDragFrom(undefined)
                  setDragOver(undefined)
                }}
              >
                <div
                  className={cn(
                    "absolute -top-3 left-3 z-10 flex items-center gap-0.5 rounded-md border bg-background px-1 py-0.5 text-[11px] shadow-sm",
                    selected ? "flex" : "hidden group-hover/widget:flex",
                  )}
                >
                  <span className="flex items-center gap-1 px-1 font-mono text-muted-foreground" title="Drag the widget to reorder">
                    <GripVertical className="size-3" />
                    {w.id}
                    <span className="text-muted-foreground/70">· {w.type}</span>
                  </span>
                  <Button variant="ghost" size="icon-xs" aria-label="Move up" disabled={i === 0} onClick={() => editing.onMove(i, i - 1)}>
                    <ArrowUp />
                  </Button>
                  <Button variant="ghost" size="icon-xs" aria-label="Move down" disabled={i === widgets.length - 1} onClick={() => editing.onMove(i, i + 1)}>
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
          })}
        </div>
      </DetailsPanelProvider>
    </PageStateProvider>
  )
}
