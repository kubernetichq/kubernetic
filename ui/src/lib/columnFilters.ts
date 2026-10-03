import type { Column, ColumnFormat } from "@/api/idp"
import { usageField } from "./usage"

/** One value a column can be filtered by, and how many rows have it. `""` stands for rows without one. */
export interface FilterOption {
  value: string
  count: number
}

/** Formats that aren't a choice among a few values: links and names are searched, the rest are dates, numbers and quantities. */
const NOT_CHOICES = new Set<ColumnFormat>(["link", "age", "number", "labels", "cluster", "bytes", "cpu"])
/** What the top bar's scope already narrows, and the name, which the search box finds. */
const SCOPED = new Set(["$cluster", "metadata.namespace", "metadata.name"])
/** More values than this is a search, not a choice. */
const MAX_OPTIONS = 30

/**
 * A cell's value as the texts it can be filtered by: a boolean reads `true`
 * or `false`, a list (a `[*]` path) is each of its items, nothing is `""`.
 * Undefined for what isn't a choice: numbers and objects.
 */
export function filterValues(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === "") return [""]
  if (typeof value === "string" || typeof value === "boolean") return [String(value)]
  if (!Array.isArray(value)) return undefined
  const out: string[] = []
  for (const v of value) {
    if (v === undefined || v === null || v === "") continue
    if (typeof v !== "string" && typeof v !== "boolean") return undefined
    out.push(String(v))
  }
  return out.length ? out : [""]
}

/**
 * The values a table's column can be filtered by, from what its rows hold,
 * or undefined when it isn't one to filter. `filter: false` never is, and
 * `filter: true` is whenever its rows differ. Left to itself, a column is
 * when it reads a field whose values are few and repeat (a visibility, a
 * language, a phase, true or false): not the first column or a link (the
 * search box finds those), not cluster or namespace (the top bar's scope),
 * not dates, numbers or quantities, and not text that differs on nearly
 * every row (a description). A column with values `selected` stays one, and
 * keeps offering them, so a filter can always be taken off.
 */
export function columnFilterOptions(column: Column, values: unknown[], opts: { first?: boolean; selected?: string[] } = {}): FilterOption[] | undefined {
  if (column.filter === false || usageField(column.path)) return undefined
  const forced = column.filter === true
  if (!forced && (opts.first || column.template !== undefined || !column.path || SCOPED.has(column.path) || NOT_CHOICES.has(column.format ?? "text"))) return undefined

  const counts = new Map<string, number>()
  let valued = 0
  for (const value of values) {
    const texts = filterValues(value)
    if (!texts) return undefined
    if (texts[0] !== "") valued++
    for (const t of new Set(texts)) counts.set(t, (counts.get(t) ?? 0) + 1)
  }
  const selected = opts.selected ?? []
  if (!selected.length) {
    // Nothing to choose between.
    if (counts.size < 2) return undefined
    if (!forced) {
      const distinct = counts.size - (counts.has("") ? 1 : 0)
      if (counts.size > MAX_OPTIONS) return undefined
      // A status is a state by definition; other text has to repeat.
      if (column.format !== "status" && distinct > Math.max(2, Math.ceil(valued / 2))) return undefined
    }
  }
  for (const s of selected) if (!counts.has(s)) counts.set(s, 0)
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => (a.value === "" ? 1 : b.value === "" ? -1 : a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: "base" })))
}

/** Whether a cell's value is one of those selected: for a list, any of its items. */
export function matchesColumnFilter(value: unknown, selected: string[]): boolean {
  return !!filterValues(value)?.some((v) => selected.includes(v))
}
