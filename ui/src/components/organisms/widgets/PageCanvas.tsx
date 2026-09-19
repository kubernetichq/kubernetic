import { ArrowDown, ArrowUp, Copy, GripVertical, Trash2 } from "lucide-react"
import { useState, type CSSProperties } from "react"
import type { Widget } from "@/api/idp"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { PageStateProvider } from "./pageState"
import { WidgetRenderer } from "./WidgetRenderer"

export interface CanvasEditing {
  selectedId?: string
  onSelect: (id: string) => void
  onMove: (from: number, to: number) => void
  onRemove: (id: string) => void
  onDuplicate: (id: string) => void
}

const span = (n: number): CSSProperties => ({ gridColumn: `span ${Math.min(12, Math.max(1, n))} / span ${Math.min(12, Math.max(1, n))}` })

/**
 * Lays out a Page's widgets on a 12-column grid and wires their shared state.
 * With `editing`, widgets become selectable and draggable (the Studio canvas);
 * they stay live, so the builder always shows real data.
 */
export function PageCanvas({ widgets, editing }: { widgets: Widget[]; editing?: CanvasEditing }) {
  const [dragFrom, setDragFrom] = useState<number>()
  const [dragOver, setDragOver] = useState<number>()
  return (
    <PageStateProvider widgets={widgets}>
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
                "group/widget relative min-w-0 rounded-xl outline-offset-4 md:[grid-column:var(--span)]",
                selected ? "outline-2 outline-primary" : "outline-1 outline-transparent hover:outline-dashed hover:outline-primary/40",
                dragOver === i && dragFrom !== i && "outline-2 outline-dashed outline-primary",
              )}
              style={{ "--span": span(w.colSpan).gridColumn } as CSSProperties}
              onClickCapture={() => editing.onSelect(w.id)}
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
                <span
                  draggable
                  onDragStart={(e) => {
                    setDragFrom(i)
                    e.dataTransfer.effectAllowed = "move"
                  }}
                  onDragEnd={() => {
                    setDragFrom(undefined)
                    setDragOver(undefined)
                  }}
                  className="flex cursor-grab items-center gap-1 px-1 font-mono text-muted-foreground active:cursor-grabbing"
                  title="Drag to reorder"
                >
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
    </PageStateProvider>
  )
}
