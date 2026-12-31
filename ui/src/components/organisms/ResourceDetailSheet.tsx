import { ChevronDown, ChevronUp, Maximize2, Minimize2, X } from "lucide-react"
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import type { ObjectRef } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { paths } from "@/lib/routing"
import { ResourceDetail } from "./ResourceDetail"
import { onWindowKey, pageScrollers, screenWidth, themeRoot, widthFromRight } from "@/lib/frame"
import { holdInPlace } from "@/lib/scrollHold"
import { pageWidthChanging, slideMs } from "@/lib/widthSteps"
import { selectedRow } from "@/components/molecules/tableFocus"
import { TableCountProvider } from "@/components/molecules/tableCount"
import { CardEdgeContext } from "@/components/molecules/cardEdge"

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
/** A screen narrower than this (`lg`) is covered, as a phone's is by a sheet. */
const PUSH_FROM = 1024
/** What `AppShell` keeps of the page beside the panel (its `lg:min-w-[360px]`): it is dragged no wider. */
const MIN_MAIN = 360
/** Read by `AppShell`'s column for the panel: how wide it would be, and how long it takes to get there. */
const PUSH_VAR = "--details-panel-width"
const SLIDE_VAR = "--details-panel-slide"
/** What the column's own 0.5rem each side (its padding, the panel's margin) leaves the panel of it. */
const COLUMN_INSET = 16
/** Toggles full screen from anywhere while the panel is open. */
const FULLSCREEN_KEY = "f"

/**
 * `AppShell`'s column for the panel, beside the page: the panel renders in it
 * and the layout does the rest. None where the screen is covered instead, or
 * outside the shell (a story of a table alone).
 */
const panelColumn = () => (screenWidth() < PUSH_FROM ? null : themeRoot().querySelector<HTMLElement>('[data-slot="details-panel"]'))

/** The widest the panel gets: what the page beside it can give and keep `MIN_MAIN`. */
function maxWidth() {
  const column = panelColumn()
  const page = column?.previousElementSibling as HTMLElement | null | undefined
  return Math.max(MIN_WIDTH, column && page ? page.offsetWidth + column.offsetWidth - MIN_MAIN : screenWidth() - PAGE_GUTTER)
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
 * The object, rendered again only when it is another one (or its tab changes): the table that opened the
 * panel renders on every change to its rows, and its `objRef` is a new one each time.
 */
const PanelBody = memo(
  function PanelBody({ objRef, pageHref, tab, onTabChange, onDeleted }: { objRef: ObjectRef; pageHref?: string; tab?: string; onTabChange: (tab: string) => void; onDeleted: () => void }) {
    return (
      // Its tables are the object's: never counted beside the title of the table it was opened from.
      <TableCountProvider value={null}>
        <ResourceDetail key={paths.object(objRef)} objRef={objRef} onDeleted={onDeleted} linkTitle={pageHref ?? true} tab={tab} onTabChange={onTabChange} />
      </TableCountProvider>
    )
  },
  (a, b) => paths.object(a.objRef) === paths.object(b.objRef) && a.pageHref === b.pageHref && a.tab === b.tab && a.onTabChange === b.onTabChange && a.onDeleted === b.onDeleted,
)

/**
 * An object's detail page, slid in from the right. Non-modal: the page stays
 * visible and clickable, and swapping `objRef` while open replaces the content
 * without animating the panel again. It doesn't cover the page: it renders
 * in `AppShell`'s column beside it, so the two share the screen as any two
 * columns do. Only a screen too narrow for both is covered, as by a sheet.
 *
 * The width is dragged from the left edge and remembered across sessions. The
 * open tab and how far it is scrolled are kept while stepping through the list
 * — so the YAML of every pod, or the same part of each, can be read in turn —
 * and start again at the default and the top the next time the panel is opened. ↑/↓ step through the list and F fills the window, from the list
 * and from inside the panel alike.
 */
export function ResourceDetailSheet({ objRef: current, pageHref, nav, onClose }: { objRef: ObjectRef | undefined; pageHref?: string; nav?: SheetNavigation; onClose: () => void }) {
  // Keep showing the last object while the sheet slides out.
  const [last, setLast] = useState(current)
  if (current && (!last || paths.object(current) !== paths.object(last))) setLast(current)
  const objRef = current ?? last

  // Deleting the object closes the panel through whatever closes it now, without rendering the object again.
  const closing = useRef(onClose)
  useLayoutEffect(() => void (closing.current = onClose))
  const onDeleted = useCallback(() => closing.current(), [])

  const [width, setWidth] = useState(storedWidth)
  const [fullScreen, setFullScreen] = useState(false)
  const [tab, setTab] = useState<string>()

  // A fresh open starts from the default tab, at the panel's own size.
  const [wasOpen, setWasOpen] = useState(!!current)
  // Whether the object is rendered in it yet (kept while it slides out, and while stepping to the next).
  const [bodyShown, setBodyShown] = useState(!!current)
  if (!!current !== wasOpen) {
    setWasOpen(!!current)
    if (current) {
      setTab(undefined)
      setFullScreen(false)
      setBodyShown(false)
    }
  }

  // The page makes room as the panel slides in, and takes it back as it leaves.
  const open = !!current
  // Before the push below, each way: the row it was opened from stays under the pointer. Then the page's
  // layouts take the width it will have once the column has slid (`pageWidthChanging`): a Page that is one
  // column at that width is one now, as the slide starts, never halfway through it.
  const widthNow = useRef(width)
  widthNow.current = width
  useEffect(() => {
    if (!open) return
    const slide = (opening: boolean) => {
      const col = panelColumn()
      const ms = col ? slideMs(col) : 0
      if (!col || !ms) return
      const final = opening ? clampWidth(widthNow.current) : parseFloat(getComputedStyle(col).paddingLeft) || 0
      pageWidthChanging(col.offsetWidth - final, ms)
    }
    holdInPlace(selectedRow())
    slide(true)
    return () => {
      holdInPlace(selectedRow())
      slide(false)
    }
  }, [open])
  // The column it renders in, known before it first opens: finding it only then would show it over the page first.
  const [column, setColumn] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const find = () => setColumn(panelColumn())
    find()
    window.addEventListener("resize", find)
    return () => window.removeEventListener("resize", find)
  }, [])
  // All the panel says is how wide it would be. The layout gives it that, or what the page can spare,
  // as the window and the sidebar change: nothing here follows them. Said on the column, the one thing that
  // reads it: a variable changed on the root restyles the whole document in WebKit, a frame's work and more.
  useEffect(() => {
    if (!open || !column) return
    column.style.setProperty(PUSH_VAR, `${width}px`)
    return () => void column.style.removeProperty(PUSH_VAR)
  }, [open, width, column])
  // While its column slides, the panel is as wide as it will be (opening: the width asked for, or what the
  // page can give, `clampWidth`) or as it was (closing), in pixels: it slides in and out whole, and nothing
  // in it wraps anew each frame. At rest it fills its column, which the window and the sidebar may resize.
  // (Not by a container query on the row: a container above the page makes WebKit restyle all of it, each frame.)
  const [sliding, setSliding] = useState<number>()
  useLayoutEffect(() => {
    if (!column) return
    const px = open ? clampWidth(width) - COLUMN_INSET : column.querySelector<HTMLElement>('[data-slot="sheet-content"]')?.offsetWidth
    // Where motion is reduced the column doesn't slide: nothing to wait for.
    if (!px || !parseFloat(getComputedStyle(column).transitionDuration)) return setSliding(undefined)
    setSliding(px)
    const settle = () => setSliding(undefined)
    const done = (e: TransitionEvent) => e.target === column && e.propertyName === "flex-basis" && settle()
    column.addEventListener("transitionend", done)
    // Reduced motion, or a transition that never runs, ends it too.
    const timer = window.setTimeout(settle, slideMs(column) + 200)
    return () => {
      column.removeEventListener("transitionend", done)
      window.clearTimeout(timer)
    }
    // Only opening and closing slide: a drag to resize changes `width` and moves no slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, column])
  // Opening, the panel slides in with its header, and the object renders once it is there: rendered with
  // the click it held the slide back, and rendered as it slides its first layout (some 70ms in WebKit)
  // stopped it halfway. Not sliding (covering a narrow screen, motion reduced), it renders at once.
  useEffect(() => {
    if (open && !bodyShown && sliding === undefined) startTransition(() => setBodyShown(true))
  }, [open, bodyShown, sliding])
  const inColumn = !!column && !fullScreen
  // Filling the window, it is still in its column (moving it out would mount the object again, and
  // lose what was typed in it), which the page keeps room for: nothing behind reflows. The column
  // is what goes over the rest of the shell then, the sidebar and the top bar included: a layer of
  // its own, the panel can't rise above them from inside it. Until the next open, so it leaves as it was.
  useLayoutEffect(() => {
    if (!column || !fullScreen) return
    column.dataset.fullscreen = "true"
    return () => void delete column.dataset.fullscreen
  }, [column, fullScreen])

  // Stepping to another object keeps the panel scrolled where it was, as it keeps the tab: the
  // same part of each can be compared in turn. The next one arrives empty and fills in, so
  // where the reader left it (`wanted`) is put back as it grows, until it is reached.
  const scroller = useRef<HTMLDivElement>(null)
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const wanted = useRef(0)
  const restoring = useRef(false)
  const restore = useCallback(() => {
    const el = scroller.current
    if (!el || !restoring.current) return
    el.scrollTop = wanted.current
    if (Math.abs(el.scrollTop - wanted.current) < 1) restoring.current = false
  }, [])
  // A fresh open starts from the top.
  useLayoutEffect(() => {
    if (!open) return
    wanted.current = 0
    restoring.current = false
  }, [open])
  const shown = objRef && paths.object(objRef)
  useLayoutEffect(() => {
    restoring.current = wanted.current > 0
    restore()
  }, [shown, restore])
  useEffect(() => {
    if (!body) return
    const observer = new ResizeObserver(restore)
    observer.observe(body)
    return () => observer.disconnect()
  }, [body, restore])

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
    // The page follows the handle, not a slide behind it.
    panelColumn()?.style.setProperty(SLIDE_VAR, "0ms")
    e.currentTarget.setPointerCapture(e.pointerId)
  }, [])
  const onHandleMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current) setWidth(clampWidth(widthFromRight(e.clientX)))
  }, [])
  const onHandleUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragging.current) return
      dragging.current = false
      panelColumn()?.style.removeProperty(SLIDE_VAR)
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
    // A portal, but under the list that opened it as far as context goes: its tables aren't that screen's.
    <CardEdgeContext.Provider value={null}>
    <Sheet open={!!current} modal={false} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        overlay={false}
        showCloseButton={false}
        // The panel takes the focus itself while stepping, and its tabs are reached by key: neither wants a ring.
        container={column}
        className={cn(
          "w-full gap-0 outline-none [&_[role=tab]]:focus-visible:border-transparent [&_[role=tab]]:focus-visible:ring-0 [&_[role=tab]]:focus-visible:outline-none",
          // In its column it is part of the page, not over it: as wide as the column, with no shadow to cast.
          // A card of its own there, beside the page's, with the same background around it.
          inColumn && "relative z-auto rounded-xl border bg-sidebar shadow-none",
          // Nor does it move by itself there: the column opening and closing is what slides it in and out. Leaving,
          // Radix keeps it until an animation ends, and this one, as long as the slide, changes nothing.
          inColumn && "data-open:animate-none! data-closed:animate-[slide-hold_var(--slide-duration)]!",
        )}
        style={inColumn ? { width: sliding !== undefined ? `${sliding}px` : "calc(100% - 0.5rem)", height: "calc(100% - 0.5rem - var(--card-gap-top, 0.5rem))", margin: "var(--card-gap-top, 0.5rem) 0.5rem 0.5rem 0", maxWidth: "none", minWidth: MIN_WIDTH } : { width: fullScreen ? "var(--screen-vw)" : width, maxWidth: "var(--screen-vw)" }}
        // Clicks on the page (e.g. another row) must not close the panel, and opening it must not steal focus.
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // It never took the focus, so on the way out it leaves it where it is — on the row.
        onCloseAutoFocus={(e) => e.preventDefault()}
        // Esc in a table's search box only leaves the box (back to its rows), the panel kept.
        onEscapeKeyDown={(e) => {
          if (e.target instanceof Element && e.target.closest('[data-slot="search-input"]')) e.preventDefault()
        }}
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
                className={cn("group absolute inset-y-0 z-10 cursor-col-resize touch-none focus-visible:outline-none", inColumn ? "-left-2 w-2" : "left-0 w-1.5")}
              >
                {inColumn ? (
                  // As the sidebar's rail: the panel's own border lit up on hover, gone before its corners start to turn.
                  <div className="absolute inset-y-0 right-0 w-px bg-foreground/30 [mask-image:linear-gradient(to_bottom,transparent_1.5rem,black_5rem,black_calc(100%_-_5rem),transparent_calc(100%_-_1.5rem))] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
                ) : (
                  /*
                    Painted over the sheet's own border. The border is translucent in dark mode and
                    would take its tone from whatever the panel covers; on the page background it
                    reads as the same gray as the sidebar's. Hovering only changes its color.
                  */
                  <div className="absolute inset-y-0 -left-px w-px bg-background">
                    <div className="size-full bg-border transition-colors group-hover:bg-muted-foreground/25 group-focus-visible:bg-muted-foreground/25" />
                  </div>
                )}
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
            <div
              ref={scroller}
              data-panel-scroller
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5"
              onScroll={(e) => {
                if (!restoring.current) wanted.current = e.currentTarget.scrollTop
              }}
              // The reader scrolling is the reader's: nothing puts it back after that.
              onWheel={() => (restoring.current = false)}
              onTouchStart={() => (restoring.current = false)}
              onPointerDown={() => (restoring.current = false)}
            >
              <div ref={setBody}>
                {bodyShown && (
                  // Arriving after the slide, it fades in rather than appearing in one frame.
                  <div className="animate-in fade-in-0">
                    <PanelBody objRef={objRef} pageHref={pageHref} tab={tab} onTabChange={setTab} onDeleted={onDeleted} />
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
    </CardEdgeContext.Provider>
  )
}
