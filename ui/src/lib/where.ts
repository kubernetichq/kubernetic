import type { Where } from "@/api/idp"
import { getPath } from "./path"

/** `a,b`, or `a|b` as several namespaces are written (`{{scope.namespace}}`). */
function asList(v: Where["value"]): string[] {
  return v === undefined ? [] : Array.isArray(v) ? v : String(v).split(/[,|]/).map((s) => s.trim())
}

/** An optional condition whose value rendered empty: it matches everything. */
export const isSkipped = (w: Where) => !!w.optional && (w.value === undefined || w.value === "" || (Array.isArray(w.value) && !w.value.length))

export function matchesWhere(obj: unknown, where: Where[] | undefined): boolean {
  if (!where?.length) return true
  return where.every((w) => {
    if (isSkipped(w)) return true
    const v = getPath(obj, w.path)
    const s = v == null ? undefined : String(v)
    switch (w.op) {
      case "eq":
        return s === String(w.value)
      case "neq":
        return s !== String(w.value)
      case "in":
        return s !== undefined && asList(w.value).includes(s)
      case "notin":
        return s === undefined || !asList(w.value).includes(s)
      // An empty value, like a label set to "", is as good as none.
      case "exists":
        return v !== undefined && v !== null && v !== ""
      case "missing":
        return v === undefined || v === null || v === ""
    }
  })
}
