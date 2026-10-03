import { ChevronDown, ChevronUp, Maximize2, Minimize2, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import type { ObjectRef } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { paths } from "@/lib/routing"
import { ResourceDetail } from "./ResourceDetail"
import { onWindowKey, pageScrollers, screenWidth, themeRoot, widthFromRight } from "@/lib/frame"
import { holdInPlace } from "@/lib/scrollHold"
import { selectedRow } from "@/components/molecules/tableFocus"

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
/** How much of the page behind stays visible while dragging, on a screen the panel covers. */
const PAGE_GUTTER = 160
const KEYBOARD_STEP = 32
/** A screen narrower than this is covered, as a phone's is by a sheet. */
const PUSH_FROM = 768
/** What the panel always leaves of the page it pushes, beside the sidebar: it is dragged no wider. */
const MIN_MAIN = 360
/** Read by `AppShell`: the room the page makes on its right, and how long it takes to. */
const PUSH_VAR = "--details-panel-width"
/** The panel's own limit, kept as the window and the sidebar change the room. */
const MAX_VAR = "--details-panel-max"
const SLIDE_VAR = "--details-panel-slide"
/** Toggles full screen from anywhere while the panel is open. */
const FULLSCREEN_KEY = "f"

/** The page the panel pushes (`AppShell`'s, the panel's room included), where there is one and the screen isn't covered. */
const pushedPage = () => (screenWidth() < PUSH_FROM ? null : themeRoot().querySelector<HTMLElement>('[data-slot="sidebar-inset"]'))

/** The widest the panel gets: never over the page it pushes, which keeps `MIN_MAIN` beside it. */
function maxWidth() {
  const page = pushedPage()
  return Math.max(MIN_WIDTH, page ? page.offsetWidth - MIN_MAIN : screenWidth() - PAGE_GUTTER)
}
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

/** A header button whose tooltip names the key that does the same thing. */
function HeaderButton({ label, shortcut, icon, ...props }: { label: string; shortcut: string; icon: ReactNode } & React.ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} {...props}>
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * An object's detail page, slid in from the right. Non-modal: the page stays
 * visible and clickable, and swapping `objRef` while open replaces the content
 * without animating the panel again. It pushes the page aside rather than
 * covering it: `AppShell` leaves the panel's width free on its right.
 *
 * The width is dragged from the left edge and remembered across sessions. The
 * open tab is kept while stepping through the list — so the YAML of every pod
 * can be read in turn — and starts again at the default the next time the panel
 * is opened. ↑/↓ step through the list and F fills the window, from the list
 * and from inside the panel alike.
 */
export function ResourceDetailSheet({ objRef: current, pageHref, nav, onClose }: { objRef: ObjectRef | undefined; pageHref?: string; nav?: SheetNavigation; onClose: () => void }) {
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

  // The page makes room as the panel slides in, and takes it back as it leaves.
  const open = !!current
  // Before the push below, each way: the row it was opened from stays under the pointer.
  useEffect(() => {
    if (!open) return
    holdInPlace(selectedRow())
    return () => holdInPlace(selectedRow())
  }, [open])
  useEffect(() => {
    if (!open) return
    const root = themeRoot()
    const page = pushedPage()
    const push = () => {
      const limit = maxWidth()
      root.style.setProperty(MAX_VAR, `${limit}px`)
      root.style.setProperty(PUSH_VAR, `${pushedPage() ? Math.min(width, limit) : 0}px`)
    }
    push()
    // The window resized, the sidebar hidden or shown: the room changes, and the panel with it.
    window.addEventListener("resize", push)
    const observer = page && new ResizeObserver(push)
    if (page) observer?.observe(page)
    return () => {
      window.removeEventListener("resize", push)
      observer?.disconnect()
      root.style.removeProperty(MAX_VAR)
      root.style.removeProperty(PUSH_VAR)
    }
  }, [open, width])

  // Filling the window means owning the scroll: the page behind must not move.
  useEffect(() => {
    if (!current || !fullScreen) return
    const scrollers = pageScrollers()
    const before = scrollers.map((el) => el.style.overflow)
    for (const el of scrollers) el.style.overflow = "hidden"
    return () => scrollers.forEach((el, i) => (el.style.overflow = before[i]))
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
    return onWindowKey(onKey)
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
    // The page follows the handle, not 200ms behind it.
    themeRoot().style.setProperty(SLIDE_VAR, "0ms")
    e.currentTarget.setPointerCapture(e.pointerId)
  }, [])
  const onHandleMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current) setWidth(clampWidth(widthFromRight(e.clientX)))
  }, [])
  const onHandleUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging.current) return
      dragging.current = false
      themeRoot().style.removeProperty(SLIDE_VAR)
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
        style={{ width: fullScreen ? "var(--screen-vw)" : width, maxWidth: fullScreen ? "var(--screen-vw)" : `var(${MAX_VAR}, var(--screen-vw))` }}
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
                  <HeaderButton label="Previous item" shortcut="↑" icon={<ChevronUp />} disabled={!nav.onPrev} onClick={nav.onPrev} />
                  <HeaderButton label="Next item" shortcut="↓" icon={<ChevronDown />} disabled={!nav.onNext} onClick={nav.onNext} />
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
                  <TooltipContent shortcut="F">{fullScreen ? "Shrink back to the panel" : "Fill the window"}</TooltipContent>
                </Tooltip>
                <HeaderButton label="Close" shortcut="Esc" icon={<X />} onClick={onClose} />
              </div>
            </SheetHeader>
            <div key={paths.object(objRef)} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
              <ResourceDetail objRef={objRef} onDeleted={onClose} linkTitle={pageHref ?? true} tab={tab} onTabChange={setTab} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
