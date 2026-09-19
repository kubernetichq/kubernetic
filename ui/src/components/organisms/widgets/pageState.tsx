import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react"
import { useWhoami } from "@/api/hooks"
import type { Widget } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { renderStrict } from "@/lib/template"

/** What a widget publishes for others to bind to: `{{ widgets.<id>.value }}`, `{{ widgets.<id>.selectedRow }}`. */
export interface WidgetState {
  value?: unknown
  selectedRow?: ClusterObject
}

interface PageStateValue {
  widgets: Record<string, WidgetState>
  setWidget: (id: string, patch: Partial<WidgetState>) => void
}

const PageStateContext = createContext<PageStateValue>({ widgets: {}, setWidget: () => {} })

export function initialValue(w: Widget): unknown {
  if (w.type !== "filter") return undefined
  if (w.default !== undefined) return w.default
  if (w.allowAll) return w.control === "cluster" ? "*" : ""
  return w.options?.[0]
}

/** Holds the live state of a Page's widgets. Filters start at their defaults. */
export function PageStateProvider({ widgets, children }: { widgets: Widget[]; children: ReactNode }) {
  const [state, setState] = useState<Record<string, WidgetState>>({})
  const setWidget = useCallback((id: string, patch: Partial<WidgetState>) => setState((s) => ({ ...s, [id]: { ...s[id], ...patch } })), [])
  // Widgets added later (e.g. in the Studio) get their defaults without resetting others.
  const merged = useMemo(() => {
    const out: Record<string, WidgetState> = {}
    for (const w of widgets) out[w.id] = state[w.id] ?? (w.type === "filter" ? { value: initialValue(w) } : {})
    return out
  }, [widgets, state])
  const value = useMemo(() => ({ widgets: merged, setWidget }), [merged, setWidget])
  return <PageStateContext.Provider value={value}>{children}</PageStateContext.Provider>
}

export function usePageState() {
  return useContext(PageStateContext)
}

/** Renders a templated value against the page (`widgets`, `user`, `now`). */
export function useBound<T>(value: T): { value: T; missing: string[] } {
  const { widgets } = usePageState()
  const user = useWhoami().data?.user
  const key = JSON.stringify(value)
  return useMemo(() => renderStrict(value, { widgets, user, now: new Date().toISOString() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, widgets, user])
}
