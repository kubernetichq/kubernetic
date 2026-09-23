import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react"
import { useWhoami } from "@/api/hooks"
import type { Query, Where, Widget } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { selectorToString } from "@/lib/k8s"
import { renderStrict } from "@/lib/template"

/** What a widget publishes for others to bind to: `{{ widgets.<id>.value }}`, `{{ widgets.<id>.selectedRow }}`. */
export interface WidgetState {
  value?: unknown
  selectedRow?: ClusterObject
  /** Conditions a clickable stat or chart contributes to widgets that list it in `filterBy`. */
  filter?: { label: string; where: Where[] }
}

interface PageStateValue {
  widgets: Record<string, WidgetState>
  /** Extra values templates can read, e.g. `object` on a detail tab. */
  context?: Record<string, unknown>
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
export function PageStateProvider({ widgets, context, children }: { widgets: Widget[]; context?: Record<string, unknown>; children: ReactNode }) {
  const [state, setState] = useState<Record<string, WidgetState>>({})
  const setWidget = useCallback((id: string, patch: Partial<WidgetState>) => setState((s) => ({ ...s, [id]: { ...s[id], ...patch } })), [])
  // Widgets added later (e.g. in the Studio) get their defaults without resetting others.
  const merged = useMemo(() => {
    const out: Record<string, WidgetState> = {}
    for (const w of widgets) out[w.id] = state[w.id] ?? (w.type === "filter" ? { value: initialValue(w) } : {})
    return out
  }, [widgets, state])
  const value = useMemo(() => ({ widgets: merged, context, setWidget }), [merged, context, setWidget])
  return <PageStateContext.Provider value={value}>{children}</PageStateContext.Provider>
}

export function usePageState() {
  return useContext(PageStateContext)
}

/** Renders a templated value against the page (`widgets`, `user`, `now`, and the page's context). */
export function useBound<T>(value: T): { value: T; missing: string[] } {
  const { widgets, context } = usePageState()
  const user = useWhoami().data?.user
  const key = JSON.stringify(value)
  return useMemo(() => renderStrict(value, { ...context, widgets, user, now: new Date().toISOString() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, widgets, context, user])
}

/**
 * Renders a widget's query. A `labelSelector` bound to a whole map, e.g.
 * `{{ widgets.x.selectedRow.spec.selector.matchLabels }}`, becomes `k=v,…`.
 */
export function useBoundQuery<Q extends Query | undefined>(query: Q): { value: Q; missing: string[] } {
  const bound = useBound(query)
  return useMemo(() => {
    const ls: unknown = bound.value?.labelSelector
    if (!ls || typeof ls !== "object") return bound
    return { ...bound, value: { ...bound.value, labelSelector: selectorToString(ls as Record<string, string>) } }
  }, [bound])
}

/** The filters currently published by the widgets listed in `filterBy`. */
export function useActiveFilters(filterBy: string[] | undefined) {
  const { widgets, setWidget } = usePageState()
  const active = (filterBy ?? []).flatMap((id) => {
    const f = widgets[id]?.filter
    return f ? [{ id, ...f }] : []
  })
  return {
    active,
    where: active.flatMap((f) => f.where),
    clear: (id: string) => setWidget(id, { value: undefined, filter: undefined }),
  }
}
