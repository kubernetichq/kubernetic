import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react"
import { useWhoami } from "@/api/hooks"
import type { Query, TableWidget, Where, Widget } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { useScope } from "@/app/scope"
import { selectorToString } from "@/lib/k8s"
import { renderStrict } from "@/lib/template"
import { matchesWhere } from "@/lib/where"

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
  /** What widgets started at (`PageStateProvider`'s `initial`): their defaults. */
  initial?: Record<string, WidgetState>
  /** Puts a widget back where it started. */
  resetWidget: (id: string) => void
}

const PageStateContext = createContext<PageStateValue>({ widgets: {}, setWidget: () => {}, resetWidget: () => {} })

const rememberedKey = (id: string) => `idp.filter.${id}`

/** What a `remember` filter was last set to in this browser. */
function remembered(id: string): string | undefined {
  try {
    return localStorage.getItem(rememberedKey(id)) ?? undefined
  } catch {
    // Unreadable or unavailable storage: start at the default.
    return undefined
  }
}

export function remember(id: string, value: string) {
  try {
    localStorage.setItem(rememberedKey(id), value)
  } catch {
    // Storage unavailable: the value lasts for this visit only.
  }
}

export function initialValue(w: Widget): unknown {
  if (w.type !== "filter") return undefined
  const stored = w.remember ? remembered(w.id) : undefined
  if (stored !== undefined) return stored
  if (w.default !== undefined) return w.default
  if (w.allowAll) return ""
  return w.options?.[0]
}

/**
 * Holds the live state of a Page's widgets. Filters start at their defaults,
 * and a widget in `initial` at that (a stat's table, at the stat's filter).
 * A new scope drops selected rows and stat/chart selections, which were picked
 * from what the old one showed; filters keep their values.
 */
export function PageStateProvider({
  widgets,
  context,
  initial,
  children,
}: {
  widgets: Widget[]
  context?: Record<string, unknown>
  initial?: Record<string, WidgetState>
  children: ReactNode
}) {
  const [state, setState] = useState<Record<string, WidgetState>>({})
  const setWidget = useCallback((id: string, patch: Partial<WidgetState>) => setState((s) => ({ ...s, [id]: { ...s[id], ...patch } })), [])
  const resetWidget = useCallback((id: string) => setState(({ [id]: _, ...rest }) => rest), [])
  const { scope } = useScope()
  const [seenScope, setSeenScope] = useState(scope)
  if (seenScope !== scope) {
    setSeenScope(scope)
    const filters = new Set(widgets.filter((w) => w.type === "filter").map((w) => w.id))
    setState((s) => Object.fromEntries(Object.entries(s).filter(([id]) => filters.has(id))))
  }
  // Widgets added later (e.g. in the Studio) get their defaults without resetting others.
  const merged = useMemo(() => {
    const out: Record<string, WidgetState> = {}
    for (const w of widgets) out[w.id] = state[w.id] ?? initial?.[w.id] ?? (w.type === "filter" ? { value: initialValue(w) } : {})
    return out
  }, [widgets, state, initial])
  const value = useMemo(() => ({ widgets: merged, context, setWidget, initial, resetWidget }), [merged, context, setWidget, initial, resetWidget])
  return <PageStateContext.Provider value={value}>{children}</PageStateContext.Provider>
}

export function usePageState() {
  return useContext(PageStateContext)
}

/**
 * Renders a templated value against the page (`widgets`, `user`, `now`, the
 * top bar's `scope`, and the page's context).
 */
export function useBound<T>(value: T): { value: T; missing: string[] } {
  const ctx = useTemplateContext()
  const key = JSON.stringify(value)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => renderStrict(value, ctx), [key, ctx])
}

/** What templates on the page read: `widgets`, `user`, `scope`, `now` and the page's context (`object` on a detail tab). */
export function useTemplateContext(): Record<string, unknown> {
  const { widgets, context } = usePageState()
  const user = useWhoami().data?.user
  const { scope } = useScope()
  return useMemo(() => ({ ...context, widgets, user, scope, now: new Date().toISOString() }), [widgets, context, user, scope])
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

/** A table as it is here: with what the first of its `cases` that matches says in place of its own. */
export function useTableCase(widget: TableWidget): TableWidget {
  const ctx = useTemplateContext()
  return useMemo(() => {
    const found = widget.cases?.find((c) => matchesWhere(ctx, c.when))
    if (!found) return widget
    return {
      ...widget,
      description: found.description ?? widget.description,
      query: found.labelSelector === undefined ? widget.query : { ...widget.query, labelSelector: found.labelSelector },
    }
  }, [widget, ctx])
}

/**
 * The filters currently published by the widgets listed in `filterBy`.
 * `changed` while they differ from where the page started (none, or a
 * stat's on its own table: `initial`), which `reset` puts back.
 */
export function useActiveFilters(filterBy: string[] | undefined) {
  const { widgets, setWidget, initial, resetWidget } = usePageState()
  const ids = filterBy ?? []
  const active = ids.flatMap((id) => {
    const f = widgets[id]?.filter
    return f ? [{ id, ...f }] : []
  })
  return {
    active,
    where: active.flatMap((f) => f.where),
    clear: (id: string) => setWidget(id, { value: undefined, filter: undefined }),
    // A widget left where it started reads its `initial` itself, so the same filter.
    changed: ids.some((id) => widgets[id]?.filter !== initial?.[id]?.filter),
    reset: () => ids.forEach(resetWidget),
  }
}
