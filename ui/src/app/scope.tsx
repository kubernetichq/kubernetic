import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useClusters } from "@/api/idpHooks"

/**
 * The cluster and namespace every screen is looked at through, picked in the
 * top bar. `cluster` is a name or `*` (all); `namespace` is a name or empty (all).
 */
export interface Scope {
  cluster: string
  namespace: string
}

export const ALL_SCOPE: Scope = { cluster: "*", namespace: "" }

/**
 * What the screen on show does with the scope. Pages read it through
 * `{{scope.cluster}}` and `{{scope.namespace}}`; screens whose URL names a
 * cluster (a resource list, an object, a cluster's explorer) pin it instead:
 * the pickers show the URL's values and a pick navigates, so following a link
 * never changes the scope behind the user's back. An object is where it is:
 * its screen locks them.
 */
export interface ScreenScope {
  /** Which pickers narrow what's on screen; the others are grayed out and don't open. */
  uses: { cluster: boolean; namespace: boolean }
  /** Values the URL fixes, shown instead of the scope. */
  pinned?: Partial<Scope>
  /** The pickers only say where the screen's object is: they don't open (an object's screen). */
  locked?: boolean
  /** Leave out "All clusters" (a screen about one cluster). */
  singleCluster?: boolean
  /** Called after a pick has updated the scope, to follow it (navigate). */
  onChange?: (next: Scope) => void
}

interface ScopeState {
  scope: Scope
  setScope: (next: Scope) => void
  screen?: ScreenScope
  setScreen: (screen: ScreenScope | undefined) => void
}

const STORAGE_KEY = "idp.scope"

function stored(): Scope {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<Scope> | null
    if (v && typeof v.cluster === "string" && v.cluster && typeof v.namespace === "string") return { cluster: v.cluster, namespace: v.namespace }
  } catch {
    // Unreadable or unavailable storage: start with everything.
  }
  return ALL_SCOPE
}

function store(scope: Scope) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(scope))
  } catch {
    // Storage unavailable: the pick lasts for this session only.
  }
}

const ScopeContext = createContext<ScopeState>({ scope: ALL_SCOPE, setScope: () => {}, setScreen: () => {} })

/** Holds the scope, remembered in this browser. A remembered cluster that is gone falls back to all. */
export function ScopeProvider({ initial, children }: { initial?: Partial<Scope>; children: ReactNode }) {
  const [scope, setScopeState] = useState<Scope>(() => (initial ? { ...ALL_SCOPE, ...initial } : stored()))
  const [screen, setScreen] = useState<ScreenScope>()
  const setScope = useCallback((next: Scope) => {
    setScopeState(next)
    store(next)
  }, [])

  const clusters = useClusters()
  const gone = clusters.isSuccess && scope.cluster !== "*" && !clusters.clusters.some((c) => c.metadata.name === scope.cluster)
  useEffect(() => {
    if (gone) setScope({ ...scope, cluster: "*" })
  }, [gone, scope, setScope])

  const value = useMemo(() => ({ scope, setScope, screen, setScreen }), [scope, setScope, screen])
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>
}

/** The scope the user picked. */
export function useScope() {
  const { scope, setScope } = useContext(ScopeContext)
  return { scope, setScope }
}

/** For the pickers: the scope, the screen's use of it, and a pick that updates both. */
export function useScopeControls() {
  const { scope, setScope, screen } = useContext(ScopeContext)
  const shown: Scope = { ...scope, ...screen?.pinned }
  const pick = (patch: Partial<Scope>) => {
    const next = { ...shown, ...patch }
    setScope(next)
    screen?.onChange?.(next)
  }
  return { shown, screen, pick }
}

/** Declares, while mounted, what the current screen does with the scope. */
export function useScreenScope(screen: ScreenScope) {
  const { setScreen } = useContext(ScopeContext)
  const key = JSON.stringify({ ...screen, onChange: undefined })
  // The latest onChange without re-registering on every render.
  const latest = useRef(screen)
  latest.current = screen
  useEffect(() => {
    const s = JSON.parse(key) as ScreenScope
    setScreen({ ...s, onChange: (next) => latest.current.onChange?.(next) })
    return () => setScreen(undefined)
  }, [key, setScreen])
}

/** Which parts of the scope a templated spec reads. */
export function scopeUses(spec: unknown): ScreenScope["uses"] {
  const s = JSON.stringify(spec ?? null)
  return { cluster: /\bscope\.cluster\b/.test(s), namespace: /\bscope\.namespace\b/.test(s) }
}
