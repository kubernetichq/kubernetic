import { ChevronDown, ChevronUp, Maximize2, Minimize2, SquareTerminal, X } from "lucide-react"
import { useLayoutEffect, useRef, type ReactNode } from "react"
import { useExecStatus, type ExecStatus } from "@/api/execConnection"
import { useTerminals, type TerminalTab } from "@/app/terminals"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { DOCK_HEIGHT_VAR } from "@/lib/layout"
import { cn } from "@/lib/utils"
import { ExecTerminal, execTitle } from "./ExecTerminal"
import { themeRoot } from "@/lib/frame"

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
        "group flex h-7 max-w-80 shrink-0 items-center gap-1.5 rounded-md border pr-0.5 pl-2 text-xs",
        active ? "border-border bg-muted text-foreground" : "border-transparent text-muted-foreground hover:bg-muted/60",
      )}
      title={`${ref.cluster} · ns/${ref.namespace} · ${state.status}`}
      // Middle-click closes, as on browser tabs.
      onAuxClick={(e) => e.button === 1 && onClose()}
    >
      <button type="button" className="flex min-w-0 items-center gap-1.5 outline-none" onClick={onSelect}>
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
  if (!t.tabs.length) return null
  const active = t.tabs.find((x) => x.id === t.activeId) ?? t.tabs[0]
  const shown = t.expanded || t.fullscreen
  return (
    <section ref={ref} aria-label="Terminals" className={cn("flex flex-col border-t bg-background", t.fullscreen ? "fixed inset-0 z-50" : "sticky bottom-0 z-30 md:bottom-2 md:border-x shadow-[0_-4px_12px_-8px_rgb(0_0_0/0.25)]")}>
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
