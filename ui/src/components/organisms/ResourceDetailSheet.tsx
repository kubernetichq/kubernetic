import { ChevronDown, ChevronUp, Maximize2, Minimize2, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import type { ObjectRef } from "@/api/types"
import { Kbd } from "@/components/atoms/Kbd"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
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
/** Toggles full screen from anywhere while the panel is open. */
const FULLSCREEN_KEY = "f"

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

/** A key typed into a field or an editor belongs to it, not to the panel. */
const editing = (el: Element | null) => !!el?.closest("input,textarea,select,[contenteditable='true']")

/**
 * A hint in the page's own colors rather than the inverted tooltip, so the key
 * cap inside it reads as a key cap in light and dark alike.
 */
function Hint({ label, keyCap }: { label: string; keyCap: string }) {
  return (
    <TooltipContent className="border bg-popover text-popover-foreground [&_svg]:bg-popover [&_svg]:fill-popover">
      {label} <Kbd className="bg-muted">{keyCap}</Kbd>
    </TooltipContent>
  )
}

/** A header button whose tooltip names the key that does the same thing. */
function HeaderButton({ label, keyCap, icon, ...props }: { label: string; keyCap: string; icon: ReactNode } & React.ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} {...props}>
          {icon}
        </Button>
      </TooltipTrigger>
      <Hint label={label} keyCap={keyCap} />
    </Tooltip>
  )
}

/**
 * An object's detail page, slid in from the right. Non-modal: the page stays
 * visible and clickable, and swapping `objRef` while open replaces the content
 * without animating the panel again.
 *
 * The width is dragged from the left edge and remembered across sessions. The
 * open tab is kept while stepping through the list — so the YAML of every pod
 * can be read in turn — and starts again at the default the next time the panel
 * is opened. ↑/↓ step through the list and F fills the window, from the list
 * and from inside the panel alike.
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

  // Filling the window means owning the scroll: the page behind must not move.
  useEffect(() => {
    if (!current || !fullScreen) return
    const { documentElement: root, body } = document
    const before = [root.style.overflow, body.style.overflow] as const
    root.style.overflow = "hidden"
    body.style.overflow = "hidden"
    return () => {
      root.style.overflow = before[0]
      body.style.overflow = before[1]
    }
  }, [current, fullScreen])

  // F works wherever the focus is — on the row the panel was opened from, or inside it.
  useEffect(() => {
    if (!current) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== FULLSCREEN_KEY || e.metaKey || e.ctrlKey || e.altKey) return
      if (editing(document.activeElement)) return
      e.preventDefault()
      setFullScreen((v) => !v)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [current])

  /** The panel's own keys, for when the focus has moved into it. */
  const onPanelKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return
    if (!nav || editing(e.target as Element)) return
    // Taken at either end of the list too: an arrow that fell through would scroll the panel.
    e.preventDefault()
    // The body remounts for the next object and takes the focused control with it,
    // so park the keyboard on the panel itself and keep stepping.
    e.currentTarget.focus({ preventScroll: true })
    ;(e.key === "ArrowUp" ? nav.onPrev : nav.onNext)?.()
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
        showCloseButton={false}
        // The panel takes the focus itself while stepping, and its tabs are reached by key: neither wants a ring.
        className="w-full gap-0 outline-none [&_[role=tab]]:focus-visible:border-transparent [&_[role=tab]]:focus-visible:ring-0 [&_[role=tab]]:focus-visible:outline-none"
        style={{ width: fullScreen ? "100vw" : width, maxWidth: "100vw" }}
        // Clicks on the page (e.g. another row) must not close the panel, and opening it must not steal focus.
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // It never took the focus, so on the way out it leaves it where it is — on the row.
        onCloseAutoFocus={(e) => e.preventDefault()}
        onKeyDown={onPanelKey}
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
                // Wide enough to grab, but only a hairline of it ever shows.
                className="group absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none focus-visible:outline-none"
              >
                {/*
                  Painted over the sheet's own border. The border is translucent in dark mode and
                  would take its tone from whatever the panel covers; on the page background it
                  reads as the same gray as the sidebar's. Hovering only changes its color.
                */}
                <div className="absolute inset-y-0 -left-px w-px bg-background">
                  <div className="size-full bg-border transition-colors group-hover:bg-muted-foreground/25 group-focus-visible:bg-muted-foreground/25" />
                </div>
              </div>
            )}
            <SheetHeader className="flex-row items-center gap-1 border-b py-2">
              <SheetTitle className="sr-only">{objRef.name}</SheetTitle>
              <SheetDescription className="sr-only">
                {objRef.resource} in {objRef.namespace ? `${objRef.cluster}/${objRef.namespace}` : objRef.cluster}
              </SheetDescription>
              {nav && (
                <>
                  <HeaderButton label="Previous item" keyCap="↑" icon={<ChevronUp />} disabled={!nav.onPrev} onClick={nav.onPrev} />
                  <HeaderButton label="Next item" keyCap="↓" icon={<ChevronDown />} disabled={!nav.onNext} onClick={nav.onNext} />
                  <span className="px-1 text-xs text-muted-foreground tabular-nums">
                    {nav.index + 1} of {nav.count}
                  </span>
                </>
              )}
              <div className="ml-auto flex items-center gap-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="sm" aria-pressed={fullScreen} onClick={() => setFullScreen((v) => !v)}>
                      {fullScreen ? <Minimize2 /> : <Maximize2 />} Full Screen
                    </Button>
                  </TooltipTrigger>
                  <Hint label={fullScreen ? "Shrink back to the panel" : "Fill the window"} keyCap="F" />
                </Tooltip>
                <HeaderButton label="Close" keyCap="Esc" icon={<X />} onClick={onClose} />
              </div>
            </SheetHeader>
            <div key={paths.object(objRef)} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
              <ResourceDetail objRef={objRef} onDeleted={onClose} linkTitle tab={tab} onTabChange={setTab} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
