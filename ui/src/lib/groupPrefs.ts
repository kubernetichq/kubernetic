import { useCallback, useSyncExternalStore } from "react"

const STORAGE_KEY = "idp.groupBy"

/** What each table's viewer groups its rows by, by the table's key (`columnsKey`): a column's header, `""` for none. */
type Prefs = Record<string, string>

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

function write(key: string, value: string | undefined) {
  const { [key]: _, ...rest } = snapshot()
  prefs = value === undefined ? rest : { ...rest, [key]: value }
  try {
    if (Object.keys(prefs).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage unavailable: the pick lasts for this session only.
  }
  listeners.forEach((l) => l())
}

/**
 * What a table's rows are grouped by: the viewer's pick, remembered per
 * browser, else the table's own (`initial`). `""` is none. Picking the
 * table's own forgets the pick, so a table changed later groups as it says.
 */
export function useGroupPref(key: string, initial: string) {
  const picked = useSyncExternalStore(subscribe, snapshot)[key]
  const set = useCallback((next: string) => write(key, next === initial ? undefined : next), [key, initial])
  const reset = useCallback(() => write(key, undefined), [key])
  return { groupBy: picked ?? initial, changed: picked !== undefined && picked !== initial, set, reset }
}
