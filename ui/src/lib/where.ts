import type { Where } from "@/api/idp"
import { getPath } from "./path"
import { pathValues } from "./quantity"

/** `a,b`, or `a|b` as several namespaces are written (`{{scope.namespace}}`). */
function asList(v: Where["value"]): string[] {
  return v === undefined ? [] : Array.isArray(v) ? v : String(v).split(/[,|]/).map((s) => s.trim())
}

/** An optional condition whose value rendered empty: it matches everything. */
export const isSkipped = (w: Where) => !!w.optional && (w.value === undefined || w.value === "" || (Array.isArray(w.value) && !w.value.length))

/**
 * Whether `obj` meets every condition. A `[*]` path reads a list, as a
 * column's does (`spec.volumes[*].csi.driver`): `eq`, `in` and `exists` hold
 * when any of its values does, `neq`, `notin` and `missing` when none is
 * what they rule out.
 */
export function matchesWhere(obj: unknown, where: Where[] | undefined): boolean {
  if (!where?.length) return true
  return where.every((w) => {
    if (isSkipped(w)) return true
    const values = w.path.includes("[*]") ? pathValues(obj, w.path) : [getPath(obj, w.path)]
    const any = (is: (s: string) => boolean) => values.some((v) => v != null && is(String(v)))
    // An empty value, like a label set to "", is as good as none.
    const there = values.some((v) => v !== undefined && v !== null && v !== "")
    switch (w.op) {
      case "eq":
        return any((s) => s === String(w.value))
      case "neq":
        return !any((s) => s === String(w.value))
      case "in":
        return any((s) => asList(w.value).includes(s))
      case "notin":
        return !any((s) => asList(w.value).includes(s))
      case "exists":
        return there
      case "missing":
        return !there
    }
  })
}
