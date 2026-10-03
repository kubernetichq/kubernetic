import { useCallback, useMemo, useSyncExternalStore } from "react"
import type { Column } from "@/api/idp"

const STORAGE_KEY = "idp.columns"

/** What each table's viewer changed, by the table's key: a column's header, and whether it shows. */
type Prefs = Record<string, Record<string, boolean>>

function stored(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")
    return v && typeof v === "object" && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}

// One copy for every table on the screen, so two tables of a type change together.
let prefs: Prefs | undefined
const listeners = new Set<() => void>()
const snapshot = () => (prefs ??= stored())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

function write(key: string, overrides: Record<string, boolean>) {
  const { [key]: _, ...rest } = snapshot()
  prefs = Object.keys(overrides).length ? { ...rest, [key]: overrides } : rest
  try {
    if (Object.keys(prefs).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage unavailable: the pick lasts for this session only.
  }
  listeners.forEach((l) => l())
}

/** An optional column: left out until the viewer turns it on, as `kubectl get` leaves a printer column with a priority to `-o wide`. */
export const isOptional = (c: Column) => !!c.priority

/**
 * The key a table's column picks are remembered under: its type, so every
 * table that follows the type's view shares them; a table with columns of its
 * own keeps its own.
 */
export function columnsKey(type: { group: string; resource: string }, own?: Column[]): string {
  const key = `${type.group}/${type.resource}`
  return own ? `${key}:${own.map((c) => c.header).join(",")}` : key
}

/**
 * Which of a table's columns show: those without a `priority`, as the viewer
 * changed them. Remembered per browser, and only as what differs from the
 * columns' own defaults, so a column added later shows as it says. The first
 * column, which opens the object, always shows.
 */
export function useColumnPrefs(key: string, columns: Column[]) {
  const overrides = useSyncExternalStore(subscribe, snapshot)[key]
  const isShown = useCallback((c: Column) => c === columns[0] || (overrides?.[c.header] ?? !isOptional(c)), [columns, overrides])
  const shown = useMemo(() => columns.filter(isShown), [columns, isShown])
  // An override left by a column the table no longer has changes nothing.
  const changed = columns.some((c, i) => i > 0 && overrides?.[c.header] !== undefined)
  const toggle = useCallback(
    (c: Column) => {
      const { [c.header]: was, ...rest } = snapshot()[key] ?? {}
      const next = !(was ?? !isOptional(c))
      write(key, next === !isOptional(c) ? rest : { ...rest, [c.header]: next })
    },
    [key],
  )
  const reset = useCallback(() => write(key, {}), [key])
  return { shown, isShown, changed, toggle, reset }
}
