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
 * however many values it has, with nothing to declare, but for those with
 * no value to tick: an age (a moment, different on every row), current usage
 * (not the row's own, and it moves), and objects (labels). A column whose
 * rows all read alike is left out too, as ticking its one value changes
 * nothing; with values `selected` it stays, and keeps offering them, so a
 * filter can always be taken off.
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
  // Nothing to choose between.
  if (!selected.length && counts.size < 2) return undefined
  for (const s of selected) if (!counts.has(s)) counts.set(s, 0)
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (a.value === "" ? 1 : b.value === "" ? -1 : a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: "base" })))
}

/** Whether a cell's value is one of those selected: for a list, any of its items. */
export function matchesColumnFilter(value: unknown, selected: string[]): boolean {
  return !!filterValues(value)?.some((v) => selected.includes(v))
}
