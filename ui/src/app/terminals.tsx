import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ExecConnection } from "@/api/execConnection"
import type { ObjectRef } from "@/api/types"

/** A shell kept in the terminal panel. */
export interface TerminalTab {
  id: string
  conn: ExecConnection
}

export interface TerminalsState {
  tabs: TerminalTab[]
  activeId?: string
  /** The panel shows its terminals; collapsed, only their tabs. */
  expanded: boolean
  fullscreen: boolean
  /** Opens a new shell in a tab of the panel and shows it. */
  open: (ref: ObjectRef, container: string, command: string[]) => void
  close: (id: string) => void
  activate: (id: string) => void
  setExpanded: (expanded: boolean) => void
  setFullscreen: (fullscreen: boolean) => void
}

const TerminalsContext = createContext<TerminalsState | null>(null)

export function useTerminals(): TerminalsState {
  const ctx = useContext(TerminalsContext)
  if (!ctx) throw new Error("useTerminals needs a TerminalsProvider")
  return ctx
}

let seq = 0

/**
 * Shells that outlive the screen they were opened from. App-wide and per user:
 * remounting with another user closes them all.
 */
export function TerminalsProvider({ children }: { children: ReactNode }) {
  const [tabs, setTabs] = useState<TerminalTab[]>([])
  const [activeId, setActiveId] = useState<string>()
  const [expanded, setExpanded] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const live = useRef(tabs)
  live.current = tabs
  useEffect(() => () => live.current.forEach((t) => t.conn.close()), [])

  const open = useCallback((ref: ObjectRef, container: string, command: string[]) => {
    const tab = { id: `term-${++seq}`, conn: new ExecConnection(ref, container, command) }
    setTabs((ts) => [...ts, tab])
    setActiveId(tab.id)
    setExpanded(true)
  }, [])
  const close = useCallback((id: string) => {
    const ts = live.current
    const i = ts.findIndex((t) => t.id === id)
    if (i < 0) return
    ts[i].conn.close()
    const rest = ts.filter((t) => t.id !== id)
    setTabs((cur) => cur.filter((t) => t.id !== id))
    // The neighbour takes over, as closing a browser tab does.
    setActiveId((a) => (a === id ? rest[Math.min(i, rest.length - 1)]?.id : a))
    if (!rest.length) setFullscreen(false)
  }, [])

  const value = useMemo<TerminalsState>(
    () => ({ tabs, activeId, expanded, fullscreen, open, close, activate: setActiveId, setExpanded, setFullscreen }),
    [tabs, activeId, expanded, fullscreen, open, close],
  )
  return <TerminalsContext.Provider value={value}>{children}</TerminalsContext.Provider>
}
