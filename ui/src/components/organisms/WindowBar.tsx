import { ArrowLeft, ArrowRight, Plus, X } from "lucide-react"
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react"
import { useNavHistory, useTabs, type NavEntry } from "@/app/navHistory"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut, ContextMenuTrigger } from "@/components/ui/context-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { dragWindow, titleBarDoubleClick } from "@/lib/desktopWindow"
import { onWindowKey } from "@/lib/frame"
import { modKey } from "@/lib/platform"
import { cn } from "@/lib/utils"

/** What a tab or a history entry says before its screen names itself. */
const entryTitle = (e: NavEntry) => e.title ?? "New tab"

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

/** How long ⌘ is held alone before the tabs show the digit that picks each. */
const HOLD_MS = 500

/**
 * Whether ⌘ is held by itself, for a moment: anything else pressed with it
 * (a shortcut under way), letting it go, or the window losing the focus ends it.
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
      if (e.key !== "Meta" || e.repeat) return stop()
      if (timer === undefined) timer = window.setTimeout(() => setHeld(true), HOLD_MS)
    })
    // The bar is only ever the window's own (never in a box on another page), so the window's keyup is its.
    const onUp = (e: KeyboardEvent) => e.key === "Meta" && stop()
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
 * The top of the desktop app's window, drawn by the app (`drawsWindowBar`):
 * room for the traffic lights, back and forward, the tabs and a new one. What
 * is left of it moves the window, as a title bar does, and a double-click
 * there zooms it. It is the background behind the card, as the sidebar is.
 */
export function WindowBar() {
  const history = useNavHistory()
  const tabs = useTabs()
  const fullscreen = useFullscreen()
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
  const onBar = (e: ReactMouseEvent) => e.target === e.currentTarget || (e.target as HTMLElement).dataset.windowDrag !== undefined
  const dragProps = {
    onMouseDown: (e: ReactMouseEvent) => {
      armed.current = e.button === 0 && e.detail === 1 && onBar(e)
    },
    onMouseMove: () => {
      if (!armed.current) return
      armed.current = false
      dragWindow()
    },
    onDoubleClick: (e: ReactMouseEvent) => onBar(e) && titleBarDoubleClick(),
  }
  if (!tabs) return null
  const many = tabs.tabs.length > 1
  const activeIndex = tabs.tabs.findIndex((t) => t.id === tabs.active)
  return (
    <div
      role="toolbar"
      aria-label="Window"
      // Over the page, which starts under it (`--window-bar`, index.css), and under dialogs and the full-screen panel.
      className={cn("fixed inset-x-0 top-0 z-40 flex h-(--window-bar) items-center gap-0.5 bg-background pr-2 select-none", fullscreen ? "pl-2" : "pl-[78px]")}
      {...dragProps}
    >
      <HistoryButton label="Back" shortcut={modKey("[")} enabled={history.canGoBack} onClick={history.back} entries={history.backEntries} go={history.go}>
        <ArrowLeft />
      </HistoryButton>
      <HistoryButton label="Forward" shortcut={modKey("]")} enabled={history.canGoForward} onClick={history.forward} entries={history.forwardEntries} go={history.go}>
        <ArrowRight />
      </HistoryButton>
      <div role="tablist" aria-label="Tabs" data-window-drag className="ml-2 flex h-full min-w-0 flex-auto items-center gap-1">
        {tabs.tabs.map(({ id, entry }, i) => {
          const active = id === tabs.active
          return (
            <ContextMenu key={id}>
              <ContextMenuTrigger asChild>
                <div
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  title={entryTitle(entry)}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move"
                    e.dataTransfer.setData("application/x-kubernetic-tab", id)
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes("application/x-kubernetic-tab")) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = "move"
                  }}
                  onDrop={(e) => {
                    const from = e.dataTransfer.getData("application/x-kubernetic-tab")
                    if (!from) return
                    e.preventDefault()
                    tabs.move(from, i)
                  }}
                  onMouseDown={(e) => {
                    // The middle button closes it, as in a browser; the left one picks it on press.
                    if (e.button === 1) e.preventDefault()
                    if (e.button === 0) tabs.select(id)
                  }}
                  onAuxClick={(e) => e.button === 1 && tabs.close(id)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
                    const next = tabs.tabs[i + (e.key === "ArrowLeft" ? -1 : 1)]
                    if (!next) return
                    tabs.select(next.id)
                    const el = e.currentTarget.parentElement?.children[i + (e.key === "ArrowLeft" ? -1 : 1)]
                    if (el instanceof HTMLElement) el.focus()
                  }}
                  className={cn(
                    "group/tab relative flex h-7 max-w-52 min-w-12 flex-[0_1_13rem] cursor-default items-center gap-1.5 rounded-md border px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    active ? "border-border bg-sidebar text-foreground" : "border-transparent text-muted-foreground hover:bg-sidebar/60 hover:text-foreground",
                  )}
                >
                  {numbered && tabKey(i, tabs.tabs.length) ? (
                    <span aria-hidden className="grid size-3.5 shrink-0 place-items-center font-mono text-[11px] leading-none font-medium text-foreground">
                      {tabKey(i, tabs.tabs.length)}
                    </span>
                  ) : (
                    <DynamicIcon name={entry.icon} className="size-3.5" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{entryTitle(entry)}</span>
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
                <ContextMenuItem onSelect={() => tabs.open(entry.path)}>Duplicate tab</ContextMenuItem>
                {!active && (
                  <ContextMenuItem onSelect={() => tabs.select(id)}>
                    Show tab
                    {tabKey(i, tabs.tabs.length) && <ContextMenuShortcut>{modKey(tabKey(i, tabs.tabs.length)!)}</ContextMenuShortcut>}
                  </ContextMenuItem>
                )}
                <ContextMenuSeparator />
                <ContextMenuItem disabled={!many} onSelect={() => tabs.close(id)}>
                  Close tab{active && <ContextMenuShortcut>{modKey("W")}</ContextMenuShortcut>}
                </ContextMenuItem>
                <ContextMenuItem disabled={!many} onSelect={() => tabs.closeOthers(id)}>
                  Close other tabs
                </ContextMenuItem>
                <ContextMenuItem disabled={!tabs.canReopen} onSelect={tabs.reopen}>
                  Reopen closed tab<ContextMenuShortcut>{modKey("⇧T")}</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem disabled={!many} onSelect={() => tabs.select(tabs.tabs[(activeIndex + 1) % tabs.tabs.length].id)}>
                  Next tab<ContextMenuShortcut>⌃⇥</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem disabled={!many} onSelect={() => tabs.select(tabs.tabs[(activeIndex - 1 + tabs.tabs.length) % tabs.tabs.length].id)}>
                  Previous tab<ContextMenuShortcut>⌃⇧⇥</ContextMenuShortcut>
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )
        })}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="New tab" onClick={() => tabs.open()} className="text-muted-foreground">
              <Plus />
            </Button>
          </TooltipTrigger>
          <TooltipContent shortcut={modKey("T")}>New tab</TooltipContent>
        </Tooltip>
      </div>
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
