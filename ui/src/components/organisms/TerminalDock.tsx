import { ChevronDown, ChevronUp, Maximize2, Minimize2, SquareTerminal, X } from "lucide-react"
import { useLayoutEffect, useRef, type ReactNode } from "react"
import { useExecStatus, type ExecStatus } from "@/api/execConnection"
import { useTerminals, type TerminalTab } from "@/app/terminals"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { DOCK_HEIGHT_VAR } from "@/lib/layout"
import { cn } from "@/lib/utils"
import { ExecTerminal, execTitle } from "./ExecTerminal"
import { pageInBox, pageScrollers, themeRoot } from "@/lib/frame"

const DOT: Record<ExecStatus["status"], string> = {
  connecting: "bg-amber-400",
  open: "bg-emerald-500",
  exited: "bg-zinc-400",
  error: "bg-red-500",
}

function DockTab({ tab, active, onSelect, onClose }: { tab: TerminalTab; active: boolean; onSelect: () => void; onClose: () => void }) {
  const state = useExecStatus(tab.conn)
  const { ref } = tab.conn
  return (
    <div
      role="tab"
      aria-selected={active}
      className={cn(
        "group flex h-7 max-w-80 shrink-0 items-center rounded-md border pr-0.5 text-xs",
        // On the background, as the window bar's tabs are, and drawn as they are: the active one the card's colour.
        active ? "border-border bg-sidebar text-foreground" : "border-transparent text-muted-foreground hover:bg-sidebar/60 hover:text-foreground",
      )}
      title={`${ref.cluster} · ns/${ref.namespace} · ${state.status}`}
      // Middle-click closes, as on browser tabs.
      onAuxClick={(e) => e.button === 1 && onClose()}
    >
      {/* The whole tab selects it, not only its text: the button fills it, up to the close button. */}
      <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch pr-1.5 pl-2 outline-none" onClick={onSelect}>
        <span className={cn("size-1.5 shrink-0 rounded-full", DOT[state.status])} />
        <span className="truncate font-mono">{ref.name}</span>
        <span className="shrink-0 font-mono">› {tab.conn.container}</span>
      </button>
      <button type="button" aria-label={`Close ${execTitle(tab.conn)}`} className="rounded p-0.5 opacity-60 hover:bg-background hover:opacity-100" onClick={onClose}>
        <X className="size-3" />
      </button>
    </div>
  )
}

function DockButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Shells kept open across navigation, one tab each, docked under every screen.
 * Every terminal stays mounted while its tab is hidden or the panel collapsed,
 * so switching never loses scrollback. Gone once the last one is closed.
 */
export function TerminalDock() {
  const t = useTerminals()
  const ref = useRef<HTMLElement>(null)
  const docked = t.tabs.length > 0 && !t.fullscreen
  // Docked, the panel takes the bottom of the screen: what fills the viewport (a log) leaves it room.
  useLayoutEffect(() => {
    const el = ref.current
    const root = themeRoot()
    if (!docked || !el) return
    const ro = new ResizeObserver(() => root.style.setProperty(DOCK_HEIGHT_VAR, `${el.offsetHeight}px`))
    ro.observe(el)
    return () => {
      ro.disconnect()
      root.style.removeProperty(DOCK_HEIGHT_VAR)
    }
  }, [docked])
  // Full screen, it is fixed to the window from inside the page's box, when the page scrolls in one
  // (the desktop app's column, `pageInBox`): WebKit draws what is in a box that scrolls on a layer
  // cut to the box, this too, the sidebar beside it showing. So the box stops scrolling meanwhile,
  // and is put back where it was.
  useLayoutEffect(() => {
    if (!t.fullscreen || !pageInBox()) return
    const box = pageScrollers()[0]
    const top = box.scrollTop
    box.style.overflowY = "visible"
    return () => {
      box.style.overflowY = ""
      box.scrollTop = top
    }
  }, [t.fullscreen])
  if (!t.tabs.length) return null
  const active = t.tabs.find((x) => x.id === t.activeId) ?? t.tabs[0]
  const shown = t.expanded || t.fullscreen
  return (
    <section
      ref={ref}
      aria-label="Terminals"
      className={cn(
        "flex flex-col border-t bg-background",
        // Under the card, outside its frame (`AppShell`), on the background around it: the card's edge sets it apart.
        t.fullscreen ? "fixed inset-x-0 top-(--window-bar) bottom-0 z-50" : "md:border-t-0 md:pb-1",
      )}
    >
      <div className="flex h-10 shrink-0 items-center gap-1 px-2">
        <SquareTerminal className="mx-1 size-4 shrink-0 text-muted-foreground" />
        <div role="tablist" aria-label="Open terminals" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {t.tabs.map((tab) => (
            <DockTab
              key={tab.id}
              tab={tab}
              active={tab.id === active.id}
              onSelect={() => (t.activate(tab.id), t.setExpanded(true))}
              onClose={() => t.close(tab.id)}
            />
          ))}
        </div>
        <DockButton label={t.fullscreen ? "Exit full screen" : "Full screen"} onClick={() => t.setFullscreen(!t.fullscreen)}>
          {t.fullscreen ? <Minimize2 /> : <Maximize2 />}
        </DockButton>
        {!t.fullscreen && (
          <DockButton label={t.expanded ? "Collapse panel" : "Expand panel"} onClick={() => t.setExpanded(!t.expanded)}>
            {t.expanded ? <ChevronDown /> : <ChevronUp />}
          </DockButton>
        )}
      </div>
      <div className={cn("px-2 pb-2", t.fullscreen ? "min-h-0 flex-1" : "h-80", !shown && "hidden")}>
        {t.tabs.map((tab) => (
          <ExecTerminal key={tab.id} conn={tab.conn} focused={shown && tab.id === active.id} focusKey={t.fullscreen} className={cn("h-full", tab.id !== active.id && "hidden")} />
        ))}
      </div>
    </section>
  )
}
