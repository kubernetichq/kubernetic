import { useCallback, useMemo, useSyncExternalStore } from "react"
import type { Column } from "@/api/idp"

const STORAGE_KEY = "idp.columns"

/** What each table's viewer changed, by the table's key: a column's header, and whether it shows; a label or annotation added as a column, as `$labels/<key>`. */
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

/** What a viewer can add a column from: a key of the rows' labels, or of their annotations. */
export type MetadataField = "labels" | "annotations"

// A column the viewer added is remembered with the rest: `$labels/<key>` among the table's overrides.
const ADDED = /^\$(labels|annotations)\/(.+)$/

/** The column a label or an annotation shows in: its value, under its key, as `kubectl get -L` adds one. */
export function metadataColumn(field: MetadataField, key: string): Column {
  return { header: key, path: `metadata.${field}[${JSON.stringify(key)}]`, description: `${field === "labels" ? "Label" : "Annotation"} ${key}` }
}

/**
 * Which of a table's columns show: those without a `priority`, as the viewer
 * changed them. Remembered per browser, and only as what differs from the
 * columns' own defaults, so a column added later shows as it says. The first
 * column, which opens the object, always shows.
 * The viewer can add columns the table doesn't list, each a label's or an
 * annotation's key (`setAdded`, which also takes them off): `columns` is
 * the table's `own` with those, before a closing Age.
 */
export function useColumnPrefs(key: string, own: Column[]) {
  const overrides = useSyncExternalStore(subscribe, snapshot)[key]
  // Each added column, and what it is remembered as.
  const added = useMemo(() => {
    const by = new Map<Column, string>()
    for (const [id, on] of Object.entries(overrides ?? {})) {
      const m = on && ADDED.exec(id)
      if (m) by.set(metadataColumn(m[1] as MetadataField, m[2]), id)
    }
    return by
  }, [overrides])
  const addedKeys = useMemo(() => {
    const keys: Record<MetadataField, string[]> = { labels: [], annotations: [] }
    for (const id of added.values()) {
      const m = ADDED.exec(id)!
      keys[m[1] as MetadataField].push(m[2])
    }
    return keys
  }, [added])
  const columns = useMemo(() => {
    if (!added.size) return own
    // Before Age when it closes the columns shown by default, else after the last of those: as a view's `extraColumns` go.
    const last = own.findLastIndex((c) => !isOptional(c))
    const end = own[last]?.format === "age" ? last : last + 1
    return [...own.slice(0, end), ...added.keys(), ...own.slice(end)]
  }, [own, added])
  const isAdded = useCallback((c: Column) => added.has(c), [added])
  const isShown = useCallback((c: Column) => c === columns[0] || added.has(c) || (overrides?.[c.header] ?? !isOptional(c)), [columns, added, overrides])
  const shown = useMemo(() => columns.filter(isShown), [columns, isShown])
  // An override left by a column the table no longer has changes nothing.
  const changed = added.size > 0 || own.some((c, i) => i > 0 && overrides?.[c.header] !== undefined)
  const toggle = useCallback(
    (c: Column) => {
      const { [c.header]: was, ...rest } = snapshot()[key] ?? {}
      const next = !(was ?? !isOptional(c))
      write(key, next === !isOptional(c) ? rest : { ...rest, [c.header]: next })
    },
    [key],
  )
  const setAdded = useCallback(
    (field: MetadataField, keys: string[]) => {
      const rest = Object.entries(snapshot()[key] ?? {}).filter(([id]) => ADDED.exec(id)?.[1] !== field)
      write(key, Object.fromEntries([...rest, ...keys.map((k) => [`$${field}/${k}`, true] as const)]))
    },
    [key],
  )
  const reset = useCallback(() => write(key, {}), [key])
  return { columns, shown, isShown, changed, toggle, reset, isAdded, addedKeys, setAdded }
}
