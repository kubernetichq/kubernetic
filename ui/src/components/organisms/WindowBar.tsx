import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type Modifier } from "@dnd-kit/core"
import { restrictToHorizontalAxis, restrictToParentElement } from "@dnd-kit/modifiers"
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ArrowLeft, ArrowRight, Copy, Minus, Plus, Square, X } from "lucide-react"
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react"
import { useNavHistory, useTabs, type NavEntry, type OpenTab, type Tabs } from "@/app/navHistory"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut, ContextMenuTrigger } from "@/components/ui/context-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  closeWindow,
  dragTab,
  dragWindow,
  dropTab,
  endTabDrag,
  framelessWindow,
  mergeWindows,
  minimiseWindow,
  onTabsTold,
  titleBarDoubleClick,
  toggleMaximiseWindow,
  windowBarHeight,
  windowMaximised,
} from "@/lib/desktopWindow"
import { onWindowKey } from "@/lib/frame"
import { toggleSidebarOpen, useSidebarOpen, useSidebarPresent } from "@/lib/sidebarOpen"
import { SidebarToggle } from "@/components/molecules/SidebarToggle"
import { ctrlKey, MOD_KEY, modHeld, modKey } from "@/lib/platform"
import { namespaceLabel, type Scope } from "@/lib/scope"
import { hasOtherWindows, tabPlaceAt } from "@/lib/tabs"
import { cn } from "@/lib/utils"

/** What a tab or a history entry says before its screen names itself. */
const entryTitle = (e: NavEntry) => e.title ?? "New tab"

/** A cluster and a namespace as a tab says them, leaving out one that isn't there. */
const scopeText = ({ cluster, namespace }: Partial<Scope>) =>
  [cluster === "*" ? "all clusters" : cluster, namespace !== undefined && namespaceLabel(namespace, "all namespaces")].filter(Boolean).join(" · ")

/** What tells a tab from others of its title: the cluster its screen shows, the namespace or both, whichever they differ in. */
function scopeApart({ id, entry, shows }: OpenTab, tabs: OpenTab[]): string {
  const same = tabs.filter((o) => o.id !== id && entryTitle(o.entry) === entryTitle(entry))
  const apart = (part: keyof Scope) => (same.some((o) => o.shows?.[part] !== undefined && o.shows[part] !== shows?.[part]) ? shows?.[part] : undefined)
  return scopeText({ cluster: apart("cluster"), namespace: apart("namespace") })
}

/** Whether the window fills the screen, where macOS hides the traffic lights and their room goes too. */
function useFullscreen() {
  const full = () => window.innerWidth === window.screen.width && window.innerHeight === window.screen.height
  const [fullscreen, setFullscreen] = useState(full)
  useEffect(() => {
    const onResize = () => setFullscreen(full())
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])
  return fullscreen
}

/** Whether the window is maximised (Windows'), which its middle button says. */
function useMaximised() {
  const [maximised, setMaximised] = useState(windowMaximised)
  useEffect(() => {
    const onResize = () => setMaximised(windowMaximised())
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])
  return maximised
}

/** How long ⌘ (Ctrl on Windows) is held alone before the tabs show the digit that picks each. */
const HOLD_MS = 500

/**
 * Whether ⌘ has been held for a moment: until then a key other than a digit
 * (a shortcut under way) calls it off; once shown, only letting go of ⌘, or
 * the window losing the focus, ends it, so ⌘1, ⌘2… step through the tabs
 * with their digits on show.
 */
function useCommandHeld() {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    let timer: number | undefined
    const stop = () => {
      window.clearTimeout(timer)
      timer = undefined
      setHeld(false)
    }
    const offKey = onWindowKey((e) => {
      if (e.key === MOD_KEY) {
        if (!e.repeat && timer === undefined) timer = window.setTimeout(() => setHeld(true), HOLD_MS)
        return
      }
      if (!modHeld(e)) return stop()
      if (!/^[1-9]$/.test(e.key)) {
        window.clearTimeout(timer)
        timer = undefined
      }
    })
    // The bar is only ever the window's own (never in a box on another page), so the window's keyup is its.
    const onUp = (e: KeyboardEvent) => e.key === MOD_KEY && stop()
    window.addEventListener("keyup", onUp)
    window.addEventListener("blur", stop)
    return () => {
      offKey()
      window.removeEventListener("keyup", onUp)
      window.removeEventListener("blur", stop)
      window.clearTimeout(timer)
    }
  }, [])
  return held
}

/**
 * How far out of the window's top a tab is dragged before it comes off it: less
 * is still a move among the others. Down the page, and past the window's edges,
 * less there: another window's top may show only just outside.
 */
const TEAR_OFF = 24
const TEAR_OFF_OUTSIDE = 8

type Point = { x: number; y: number }

/** Where the pointer of a drag is in the window, from where it was pressed and how far it went. */
const pointer = (press: Event | null, by: Point): Point | undefined => (press instanceof MouseEvent ? { x: press.clientX + by.x, y: press.clientY + by.y } : undefined)

/** Whether a tab dragged to a point is off the window's top, to go to another window or one of its own. */
const tornOff = (p: Point | undefined): p is Point =>
  !!p && (p.y > windowBarHeight() + TEAR_OFF || p.y < -TEAR_OFF_OUTSIDE || p.x < -TEAR_OFF_OUTSIDE || p.x > window.innerWidth + TEAR_OFF_OUTSIDE)

const inWindow = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < window.innerWidth && p.y < window.innerHeight

/** A dragged tab stays among the others until it is torn off, and then follows the pointer. */
const alongTheBar: Modifier = (args) =>
  tornOff(pointer(args.activatorEvent, args.transform)) ? args.transform : restrictToParentElement({ ...args, transform: restrictToHorizontalAxis(args) })

/**
 * Whether a window's tab is the app's only one, with nowhere to go: dragged, it
 * moves the window, as the bar around it does. Asked at each press: no window
 * hears of the others coming and going.
 */
const isLoneTab = (tabs: Tabs) => tabs.tabs.length === 1 && !hasOtherWindows()

/** Where a tab dragged from another window would go in this one, while it is over its top. */
function useIncoming(): number | undefined {
  const [edge, setEdge] = useState<number>()
  useEffect(
    () =>
      onTabsTold((e) => {
        if (e.type === "over") setEdge(e.x === undefined ? undefined : tabPlaceAt(e.x).edge)
        if (e.type === "join") setEdge(undefined)
      }),
    [],
  )
  return edge
}

/**
 * The top of the desktop app's window, drawn by the app (`drawsWindowBar`):
 * room for the traffic lights (macOS) or the window's buttons (Windows, whose
 * window has no frame), back and forward, the tabs and a new one. What is left
 * of it moves the window, as a title bar does, and a double-click there zooms
 * (or maximises) it. It is the background behind the card, as the sidebar is.
 */
export function WindowBar() {
  const history = useNavHistory()
  const tabs = useTabs()
  const sidebar = useSidebarPresent()
  const sidebarOpen = useSidebarOpen()
  const fullscreen = useFullscreen()
  const frameless = framelessWindow()
  const incoming = useIncoming()
  // The tab dragged off this window's top, and whether the app was told to look for a window under it.
  const [torn, setTorn] = useState<string>()
  const outside = useRef(false)
  const stopLooking = () => {
    if (outside.current) endTabDrag()
    outside.current = false
  }
  // A tab is dragged once the pointer has moved a little: a press alone picks it.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  // Held, ⌘ shows each tab's digit in place of its icon: ⌘1–⌘8, and ⌘9 for the last.
  const numbered = useCommandHeld()
  // A press on the bar itself moves the window once the pointer moves, as Wails' own runtime does:
  // a click stays a click (and a double-click a zoom). Never from a control on it.
  const armed = useRef(false)
  useEffect(() => {
    const disarm = () => (armed.current = false)
    window.addEventListener("mouseup", disarm, true)
    return () => window.removeEventListener("mouseup", disarm, true)
  }, [])
  const onLoneTab = (e: ReactMouseEvent) => !!tabs && isLoneTab(tabs) && !!(e.target as HTMLElement).closest("[data-window-tab]")
  const onBar = (e: ReactMouseEvent) => e.target === e.currentTarget || (e.target as HTMLElement).dataset.windowDrag !== undefined
  const dragProps = {
    onMouseDown: (e: ReactMouseEvent) => {
      armed.current = e.button === 0 && e.detail === 1 && (onBar(e) || onLoneTab(e))
    },
    onMouseMove: () => {
      if (!armed.current) return
      armed.current = false
      dragWindow()
    },
    onDoubleClick: (e: ReactMouseEvent) => onBar(e) && titleBarDoubleClick(),
  }
  if (!tabs) return null
  const ids = tabs.tabs.map((t) => t.id)
  return (
    <div
      role="toolbar"
      aria-label="Window"
      data-window-top
      // Over the page, which starts under it (`--window-bar`, index.css), and under dialogs. What fills the window
      // (the full-screen panel, terminals, logs) starts under it too: the traffic lights are over this bar alone.
      className={cn(
        "fixed inset-x-0 top-0 z-40 flex h-(--window-bar) items-center gap-0.5 bg-background select-none",
        frameless ? "pl-2" : fullscreen ? "px-2" : "pr-2 pl-[78px]",
      )}
      {...dragProps}
    >
      {/* The sidebar's button, always here (left of back and forward) on a screen that has one. In a window as
          narrow as a phone the sidebar is a sheet, which the top bar's button opens. */}
      {sidebar && <SidebarToggle size="icon-xs" open={sidebarOpen} onToggle={toggleSidebarOpen} className="mr-1 max-md:hidden" />}
      <HistoryButton label="Back" shortcut={modKey("[")} enabled={history.canGoBack} onClick={history.back} entries={history.backEntries} go={history.go}>
        <ArrowLeft />
      </HistoryButton>
      <HistoryButton label="Forward" shortcut={modKey("]")} enabled={history.canGoForward} onClick={history.forward} entries={history.forwardEntries} go={history.go}>
        <ArrowRight />
      </HistoryButton>
      <div role="tablist" aria-label="Tabs" data-window-drag className="ml-2 flex h-full min-w-0 flex-auto items-center gap-1">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[alongTheBar]}
          autoScroll={false}
          onDragMove={({ active, activatorEvent, delta }) => {
            const p = pointer(activatorEvent, delta)
            const off = tornOff(p)
            setTorn(off ? String(active.id) : undefined)
            // Within its own window, which is in front, no other is under it.
            if (!off || inWindow(p)) return stopLooking()
            outside.current = true
            dragTab({ ...p, bar: windowBarHeight() })
          }}
          onDragCancel={() => {
            setTorn(undefined)
            stopLooking()
          }}
          onDragEnd={({ active, over, activatorEvent, delta }) => {
            const id = String(active.id)
            const p = pointer(activatorEvent, delta)
            setTorn(undefined)
            outside.current = false
            if (tornOff(p)) dropTab(id, ids.length === 1, { ...p, bar: windowBarHeight() })
            else if (over) tabs.move(id, ids.indexOf(String(over.id)))
          }}
        >
          <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
            {tabs.tabs.map((tab, i) => (
              <TabPill key={tab.id} tabs={tabs} tab={tab} index={i} numbered={numbered} torn={torn === tab.id} />
            ))}
          </SortableContext>
        </DndContext>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="New tab" onClick={() => tabs.open()} className="text-muted-foreground">
              <Plus />
            </Button>
          </TooltipTrigger>
          <TooltipContent shortcut={modKey("T")}>New tab</TooltipContent>
        </Tooltip>
      </div>
      {incoming !== undefined && <div aria-hidden className="pointer-events-none absolute inset-y-1.5 w-0.5 -translate-x-1/2 rounded-full bg-primary" style={{ left: incoming }} />}
      {frameless && <WindowControls />}
    </div>
  )
}

/**
 * A tab of the window bar: picked on press, dragged among the others (which
 * make room) to move it, and off the bar (`torn`) to another window's or to a
 * window of its own. The app's only tab isn't dragged (`isLoneTab`).
 */
function TabPill({ tabs, tab, index, numbered, torn }: { tabs: Tabs; tab: OpenTab; index: number; numbered: boolean; torn: boolean }) {
  const { id, entry } = tab
  const apart = scopeApart(tab, tabs.tabs)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  const active = id === tabs.active
  const many = tabs.tabs.length > 1
  const activeIndex = tabs.tabs.findIndex((t) => t.id === tabs.active)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={setNodeRef}
          {...attributes}
          {...listeners}
          onPointerDown={(e) => !isLoneTab(tabs) && listeners?.onPointerDown?.(e)}
          role="tab"
          data-window-tab
          aria-selected={active}
          tabIndex={active ? 0 : -1}
          title={[entryTitle(entry), scopeText(tab.shows ?? {})].filter(Boolean).join("\n")}
          onMouseDown={(e) => {
            // The middle button closes it, as in a browser; the left one picks it on press.
            if (e.button === 1) e.preventDefault()
            if (e.button === 0) tabs.select(id)
          }}
          onAuxClick={(e) => e.button === 1 && tabs.close(id)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
            const next = tabs.tabs[index + (e.key === "ArrowLeft" ? -1 : 1)]
            if (!next) return
            tabs.select(next.id)
            const el = e.currentTarget.parentElement?.children[index + (e.key === "ArrowLeft" ? -1 : 1)]
            if (el instanceof HTMLElement) el.focus()
          }}
          style={{ transform: CSS.Translate.toString(transform), transition }}
          className={cn(
            isDragging && "z-10",
            torn && "opacity-90 shadow-lg",
            "group/tab relative flex h-7 max-w-52 min-w-12 flex-[0_1_13rem] cursor-default items-center gap-1.5 rounded-md border px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            active ? "border-border bg-sidebar text-foreground" : "border-transparent text-muted-foreground hover:bg-sidebar/60 hover:text-foreground",
          )}
        >
          {numbered && tabKey(index, tabs.tabs.length) ? (
            <span aria-hidden className="grid size-3.5 shrink-0 place-items-center font-mono text-[11px] leading-none font-medium text-foreground">
              {tabKey(index, tabs.tabs.length)}
            </span>
          ) : (
            <DynamicIcon name={entry.icon} className="size-3.5" />
          )}
          <span className="min-w-0 flex-1 truncate">
            {entryTitle(entry)}
            {apart && <span className="ml-1.5 text-muted-foreground">{apart}</span>}
          </span>
          {many && (
            <button
              type="button"
              aria-label={`Close ${entryTitle(entry)}`}
              title={`Close tab (${modKey("W")})`}
              tabIndex={-1}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => tabs.close(id)}
              className={cn("-mr-1 grid size-4 shrink-0 place-items-center rounded-sm hover:bg-muted", !active && "invisible group-hover/tab:visible")}
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </ContextMenuTrigger>
      {/* Each key named where it does the same: ⌘W closes the tab in front, ⌘1–⌘8 and ⌘9 pick one. */}
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => tabs.open()}>
          New tab<ContextMenuShortcut>{modKey("T")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => tabs.open(entry.path, id)}>Duplicate tab</ContextMenuItem>
        {!active && (
          <ContextMenuItem onSelect={() => tabs.select(id)}>
            Show tab
            {tabKey(index, tabs.tabs.length) && <ContextMenuShortcut>{modKey(tabKey(index, tabs.tabs.length)!)}</ContextMenuShortcut>}
          </ContextMenuItem>
        )}
        <ContextMenuItem disabled={!many} onSelect={() => tabs.tearOff(id)}>
          Move tab to new window
        </ContextMenuItem>
        <MergeWindowsItem />
        <ContextMenuSeparator />
        <CloseTabItem tabs={tabs} id={id} />
        <ContextMenuItem disabled={!many} onSelect={() => tabs.closeOthers(id)}>
          Close other tabs
        </ContextMenuItem>
        <ContextMenuItem disabled={!tabs.canReopen} onSelect={tabs.reopen}>
          Reopen closed tab<ContextMenuShortcut>{modKey("⇧T")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!many} onSelect={() => tabs.select(tabs.tabs[(activeIndex + 1) % tabs.tabs.length].id)}>
          Next tab<ContextMenuShortcut>{ctrlKey("⇥")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!many} onSelect={() => tabs.select(tabs.tabs[(activeIndex - 1 + tabs.tabs.length) % tabs.tabs.length].id)}>
          Previous tab<ContextMenuShortcut>{ctrlKey("⇧⇥")}</ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** Closes a tab, as ⌘W does the one in front: a window's only one while the app has others, asked as the menu opens. */
function CloseTabItem({ tabs, id }: { tabs: Tabs; id: string }) {
  const [others] = useState(hasOtherWindows)
  return (
    <ContextMenuItem disabled={tabs.tabs.length < 2 && !others} onSelect={() => tabs.close(id)}>
      Close tab{id === tabs.active && <ContextMenuShortcut>{modKey("W")}</ContextMenuShortcut>}
    </ContextMenuItem>
  )
}

/** Brings the other windows' tabs into this one. Asked as the menu opens: no window hears of the others coming and going. */
function MergeWindowsItem() {
  const [others] = useState(hasOtherWindows)
  return (
    <ContextMenuItem disabled={!others} onSelect={mergeWindows}>
      Merge all windows
    </ContextMenuItem>
  )
}

/**
 * The window's buttons, at the bar's right as Windows draws them: minimise,
 * maximise (restore when it is) and close, which goes red under the pointer.
 * Not the bar's to drag from.
 */
function WindowControls() {
  const maximised = useMaximised()
  const button = "grid h-full w-11.5 place-items-center text-muted-foreground transition-colors hover:text-foreground [&_svg]:size-3.5 [&_svg]:stroke-[1.25]"
  return (
    <div className="ml-2 flex h-full shrink-0" onDoubleClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label="Minimise" title="Minimise" tabIndex={-1} onClick={minimiseWindow} className={cn(button, "hover:bg-muted")}>
        <Minus />
      </button>
      <button
        type="button"
        aria-label={maximised ? "Restore" : "Maximise"}
        title={maximised ? "Restore" : "Maximise"}
        tabIndex={-1}
        onClick={toggleMaximiseWindow}
        className={cn(button, "hover:bg-muted")}
      >
        {maximised ? <Copy className="-scale-x-100" /> : <Square className="size-3!" />}
      </button>
      <button type="button" aria-label="Close" title="Close" tabIndex={-1} onClick={closeWindow} className={cn(button, "hover:bg-[#c42b1c] hover:text-white")}>
        <X />
      </button>
    </div>
  )
}

/** The digit that picks the tab at `i` of `count` with ⌘: 1–8, and 9 for the last. */
const tabKey = (i: number, count: number) => (i === count - 1 && count > 8 ? "9" : i < 8 ? String(i + 1) : undefined)

/** Back or forward; right-clicked, where each step leads, as a browser's buttons list them. */
function HistoryButton({
  label,
  shortcut,
  enabled,
  onClick,
  entries,
  go,
  children,
}: {
  label: string
  shortcut: string
  enabled: boolean
  onClick: () => void
  entries: { entry: NavEntry; delta: number }[]
  go: (delta: number) => void
  children: ReactNode
}) {
  return (
    <ContextMenu>
      <Tooltip>
        <ContextMenuTrigger asChild disabled={!entries.length}>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label={label} disabled={!enabled} onClick={onClick} className="text-muted-foreground">
              {children}
            </Button>
          </TooltipTrigger>
        </ContextMenuTrigger>
        <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
      </Tooltip>
      <ContextMenuContent className="max-w-72">
        {entries.slice(0, 15).map(({ entry, delta }, i) => (
          <ContextMenuItem key={entry.key + delta} onSelect={() => go(delta)}>
            <DynamicIcon name={entry.icon} className="size-3.5" />
            <span className="truncate">{entryTitle(entry)}</span>
            {/* One step is the button's key. */}
            {i === 0 && <ContextMenuShortcut>{shortcut}</ContextMenuShortcut>}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}
