import type { OrderBy } from "@/api/idp"
import { getPath } from "./path"
import { intentOf } from "./status"

/**
 * Compares two objects by `order`, its first rule that tells them apart
 * deciding: the values in `first` lead, in that order, and equal the rest
 * where it is set, as the statuses that read as `firstIntents` do; else by value, ascending unless `descending`. An object
 * with no value there comes last either way.
 */
export function compareBy(order: OrderBy[] | undefined): (a: unknown, b: unknown) => number {
  return (a, b) => {
    for (const s of order ?? []) {
      const x = getPath(a, s.path)
      const y = getPath(b, s.path)
      const d = s.firstIntents ? rank(s.firstIntents, intentOf(x)) - rank(s.firstIntents, intentOf(y)) : s.first ? rank(s.first, x) - rank(s.first, y) : compareValues(x, y, s.descending)
      if (d) return d
    }
    return 0
  }
}

function rank(first: string[], v: unknown): number {
  const i = first.indexOf(String(v))
  return i < 0 ? first.length : i
}

function compareValues(x: unknown, y: unknown, descending?: boolean): number {
  if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1
  const d = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })
  return descending ? -d : d
}
