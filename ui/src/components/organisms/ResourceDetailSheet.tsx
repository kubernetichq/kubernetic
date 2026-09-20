import { ChevronDown, ChevronUp, Maximize2, Minimize2 } from "lucide-react"
import { useCallback, useRef, useState } from "react"
import type { ObjectRef } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { paths } from "@/lib/routing"
import { ResourceDetail } from "./ResourceDetail"

/** Where the shown object sits in the list it was opened from. */
export interface SheetNavigation {
  index: number
  count: number
  onPrev?: () => void
  onNext?: () => void
}

const WIDTH_KEY = "idp.detailsPanel.width"
/** Matches the old `sm:max-w-2xl`. */
const DEFAULT_WIDTH = 672
const MIN_WIDTH = 360
/** How much of the page behind stays visible while dragging. */
const PAGE_GUTTER = 160
const KEYBOARD_STEP = 32

const maxWidth = () => Math.max(MIN_WIDTH, window.innerWidth - PAGE_GUTTER)
const clampWidth = (w: number) => Math.min(Math.max(w, MIN_WIDTH), maxWidth())

function storedWidth(): number {
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(w) && w > 0 ? clampWidth(w) : DEFAULT_WIDTH
  } catch {
    return DEFAULT_WIDTH
  }
}

function storeWidth(w: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(w))
  } catch {
    // Storage unavailable: the width lasts for this session only.
  }
}

/**
 * An object's detail page, slid in from the right. Non-modal: the page stays
 * visible and clickable, and swapping `objRef` while open replaces the content
 * without animating the panel again.
 *
 * The width is dragged from the left edge and remembered across sessions. The
 * open tab is kept while stepping through the list — so the YAML of every pod
 * can be read in turn — and starts again at the default the next time the panel
 * is opened.
 */
export function ResourceDetailSheet({ objRef: current, nav, onClose }: { objRef: ObjectRef | undefined; nav?: SheetNavigation; onClose: () => void }) {
  // Keep showing the last object while the sheet slides out.
  const [last, setLast] = useState(current)
  if (current && (!last || paths.object(current) !== paths.object(last))) setLast(current)
  const objRef = current ?? last

  const [width, setWidth] = useState(storedWidth)
  const [fullScreen, setFullScreen] = useState(false)
  const [tab, setTab] = useState<string>()

  // A fresh open starts from the default tab, at the panel's own size.
  const [wasOpen, setWasOpen] = useState(!!current)
  if (!!current !== wasOpen) {
    setWasOpen(!!current)
    if (current) {
      setTab(undefined)
      setFullScreen(false)
    }
  }

  const dragging = useRef(false)
  const onHandleDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragging.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
  }, [])
  const onHandleMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current) setWidth(clampWidth(window.innerWidth - e.clientX))
  }, [])
  const onHandleUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging.current) return
      dragging.current = false
      e.currentTarget.releasePointerCapture(e.pointerId)
      storeWidth(width)
    },
    [width],
  )
  const onHandleKey = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowLeft" ? KEYBOARD_STEP : e.key === "ArrowRight" ? -KEYBOARD_STEP : 0
    if (!step) return
    e.preventDefault()
    setWidth((w) => {
      const next = clampWidth(w + step)
      storeWidth(next)
      return next
    })
  }, [])

  return (
    <Sheet open={!!current} modal={false} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        overlay={false}
        className="w-full gap-0"
        style={{ width: fullScreen ? "100vw" : width, maxWidth: "100vw" }}
        // Clicks on the page (e.g. another row) must not close the panel, and opening it must not steal focus.
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // It never took the focus, so on the way out it leaves it where it is — on the row.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {objRef && (
          <>
            {!fullScreen && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize panel"
                title="Drag to resize"
                tabIndex={0}
                onPointerDown={onHandleDown}
                onPointerMove={onHandleMove}
                onPointerUp={onHandleUp}
                onPointerCancel={onHandleUp}
                onKeyDown={onHandleKey}
                className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none bg-transparent transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none"
              />
            )}
            <SheetHeader className="flex-row items-center gap-1 border-b py-2 pr-12">
              <SheetTitle className="sr-only">{objRef.name}</SheetTitle>
              <SheetDescription className="sr-only">
                {objRef.resource} in {objRef.namespace ? `${objRef.cluster}/${objRef.namespace}` : objRef.cluster}
              </SheetDescription>
              {nav && (
                <>
                  <Button variant="ghost" size="icon-sm" aria-label="Previous item" title="Previous item (↑ in the list)" disabled={!nav.onPrev} onClick={nav.onPrev}>
                    <ChevronUp />
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label="Next item" title="Next item (↓ in the list)" disabled={!nav.onNext} onClick={nav.onNext}>
                    <ChevronDown />
                  </Button>
                  <span className="px-1 text-xs text-muted-foreground tabular-nums">
                    {nav.index + 1} of {nav.count}
                  </span>
                </>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                aria-pressed={fullScreen}
                title={fullScreen ? "Shrink back to the panel" : "Widen the panel to the whole window"}
                onClick={() => setFullScreen((v) => !v)}
              >
                {fullScreen ? <Minimize2 /> : <Maximize2 />} Full Screen
              </Button>
            </SheetHeader>
            <div key={paths.object(objRef)} className="min-h-0 flex-1 overflow-y-auto p-5">
              <ResourceDetail objRef={objRef} onDeleted={onClose} linkTitle tab={tab} onTabChange={setTab} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
