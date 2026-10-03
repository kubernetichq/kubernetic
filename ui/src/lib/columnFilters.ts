import type { Column } from "@/api/idp"
import { usageField } from "./usage"

/** One value a column can be filtered by, and how many rows have it. `""` stands for rows without one. */
export interface FilterOption {
  value: string
  count: number
}

/**
 * A cell's value as the texts it can be filtered by: a number or a boolean
 * reads as it shows, a list (a `[*]` path) is each of its items, nothing is
 * `""`. Undefined for what has no text to tick: an object (labels).
 */
export function filterValues(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === "") return [""]
  if (typeof value !== "object") return [String(value)]
  if (!Array.isArray(value)) return undefined
  const out: string[] = []
  for (const v of value) {
    if (v === undefined || v === null || v === "") continue
    if (typeof v === "object") return undefined
    out.push(String(v))
  }
  return out.length ? out : [""]
}

/**
 * The values a table's column can be filtered by, from what its rows hold,
 * or undefined when there is nothing to pick. Every column is one to filter,
 * however many values it has or few (one is enough: a list that is all
 * `Active` says so, and narrows once a row isn't), with nothing to declare,
 * but for those with no value to tick: an age (a moment, different on every
 * row), current usage (not the row's own, and it moves), and objects
 * (labels). Values `selected` are always offered, whatever the rows hold
 * now, so a filter can always be taken off.
 */
export function columnFilterOptions(column: Column, values: unknown[], opts: { selected?: string[] } = {}): FilterOption[] | undefined {
  if (usageField(column.path) || column.format === "age" || column.format === "labels") return undefined

  const counts = new Map<string, number>()
  for (const value of values) {
    const texts = filterValues(value)
    if (!texts) return undefined
    for (const t of new Set(texts)) counts.set(t, (counts.get(t) ?? 0) + 1)
  }
  const selected = opts.selected ?? []
  // No rows, so no values.
  if (!selected.length && !counts.size) return undefined
  for (const s of selected) if (!counts.has(s)) counts.set(s, 0)
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (a.value === "" ? 1 : b.value === "" ? -1 : a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: "base" })))
}

/** Whether a cell's value is one of those selected: for a list, any of its items. */
export function matchesColumnFilter(value: unknown, selected: string[]): boolean {
  return !!filterValues(value)?.some((v) => selected.includes(v))
}

/** A label's value is at most this long. An annotation's longer one (a manifest, a checksum list) is nothing to tick: its key alone is. */
const LONGEST_VALUE = 63

const pair = (key: string, value: unknown) => (String(value ?? "").length > LONGEST_VALUE ? key : `${key}=${value ?? ""}`)

/**
 * What a table can be filtered by from its rows' labels or annotations, which
 * need no column: each `key=value` any row holds, or the key alone where the
 * value is too long to tick. Undefined when no row has any. Values `selected`
 * are always offered, as a column's are.
 */
export function metadataFilterOptions(maps: (Record<string, string> | undefined)[], opts: { selected?: string[] } = {}): FilterOption[] | undefined {
  const counts = new Map<string, number>()
  for (const map of maps) {
    for (const [key, value] of Object.entries(map ?? {})) {
      const p = pair(key, value)
      counts.set(p, (counts.get(p) ?? 0) + 1)
    }
  }
  for (const s of opts.selected ?? []) if (!counts.has(s)) counts.set(s, 0)
  if (!counts.size) return undefined
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: "base" }))
}

/**
 * Whether labels (or annotations) pass those selected, as a label selector
 * reads: any of the values picked for a key (`app in (a, b)`), and every key
 * picked. A key picked alone passes whatever its value.
 */
export function matchesMetadataFilter(map: Record<string, string> | undefined, selected: string[]): boolean {
  const byKey = new Map<string, boolean>()
  for (const s of selected) {
    const eq = s.indexOf("=")
    const key = eq < 0 ? s : s.slice(0, eq)
    const has = map !== undefined && key in map
    byKey.set(key, byKey.get(key) || (has && (eq < 0 || String(map[key] ?? "") === s.slice(eq + 1))))
  }
  return [...byKey.values()].every(Boolean)
}
