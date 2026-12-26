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
  if (usageField(column.path) || ["age", "nextRun", "duration", "labels"].includes(column.format ?? "")) return undefined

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

/** One thing a label or annotation key can be filtered by, among its key's (`group`): that it exists, that it doesn't, or one of its values. */
export interface MetadataFilterOption extends FilterOption {
  /** The key. */
  group: string
  /** What it reads as under its key. */
  label: string
}

/** A label's value is at most this long. An annotation's longer one (a manifest, a checksum list) is nothing to tick: its key still exists or doesn't. */
const LONGEST_VALUE = 63

/** What is picked is written as a label selector's terms: `key=value`, `key` (exists) and `!key` (does not exist). */
function term(selected: string): { key: string; value?: string; exists?: boolean } {
  if (selected.startsWith("!")) return { key: selected.slice(1), exists: false }
  const eq = selected.indexOf("=")
  return eq < 0 ? { key: selected, exists: true } : { key: selected.slice(0, eq), value: selected.slice(eq + 1) }
}

/** A term as a chip says it: `tier=web`, `tier exists`, `tier does not exist`. */
export function metadataFilterText(selected: string): string {
  const t = term(selected)
  return t.exists === undefined ? selected : `${t.key} ${t.exists ? "exists" : "does not exist"}`
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })

/**
 * What a table can be filtered by from its rows' labels or annotations, which
 * need no column: by key, each offering that it exists, that it doesn't, and
 * the values the rows hold for it. Undefined when no row has any. Terms
 * `selected` are always offered, as a column's values are.
 */
export function metadataFilterOptions(maps: (Record<string, string> | undefined)[], opts: { selected?: string[] } = {}): MetadataFilterOption[] | undefined {
  const keys = new Map<string, { rows: number; values: Map<string, number> }>()
  const of = (key: string) => {
    let k = keys.get(key)
    if (!k) keys.set(key, (k = { rows: 0, values: new Map() }))
    return k
  }
  for (const map of maps) {
    for (const [key, raw] of Object.entries(map ?? {})) {
      const k = of(key)
      k.rows++
      const value = String(raw ?? "")
      if (value.length <= LONGEST_VALUE) k.values.set(value, (k.values.get(value) ?? 0) + 1)
    }
  }
  for (const s of opts.selected ?? []) {
    const t = term(s)
    const k = of(t.key)
    if (t.value !== undefined && !k.values.has(t.value)) k.values.set(t.value, 0)
  }
  if (!keys.size) return undefined
  return [...keys]
    .sort(([a], [b]) => byText(a, b))
    .flatMap(([key, k]) => [
      { group: key, value: key, label: "Exists", count: k.rows },
      { group: key, value: `!${key}`, label: "Does not exist", count: maps.length - k.rows },
      ...[...k.values].sort(([a], [b]) => byText(a, b)).map(([value, count]) => ({ group: key, value: `${key}=${value}`, label: value || "(empty)", count })),
    ])
}

/** The keys the rows' labels (or annotations) hold, each to add as a column, with the rows that have it. Those `selected` are always offered. */
export function metadataKeyOptions(maps: (Record<string, string> | undefined)[], selected: string[] = []): FilterOption[] {
  const counts = new Map<string, number>(selected.map((k) => [k, 0]))
  for (const map of maps) for (const key of Object.keys(map ?? {})) counts.set(key, (counts.get(key) ?? 0) + 1)
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => byText(a.value, b.value))
}

/** The rows that have each key: what its "Exists" counts. */
export function metadataKeyCounts(options: MetadataFilterOption[]): Record<string, number> {
  return Object.fromEntries(options.filter((o) => o.value === o.group).map((o) => [o.group, o.count]))
}

/**
 * Whether labels (or annotations) pass the terms selected, as a label
 * selector reads: any of those picked for a key (`app in (a, b)`), and every
 * key picked.
 */
export function matchesMetadataFilter(map: Record<string, string> | undefined, selected: string[]): boolean {
  const byKey = new Map<string, boolean>()
  for (const s of selected) {
    const t = term(s)
    const has = map !== undefined && t.key in map
    const passes = t.exists !== undefined ? has === t.exists : has && String(map[t.key] ?? "") === t.value
    byKey.set(t.key, byKey.get(t.key) || passes)
  }
  return [...byKey.values()].every(Boolean)
}
