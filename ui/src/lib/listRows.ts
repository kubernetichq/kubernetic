import type { ClusterObject } from "@/api/types"

export interface RowRef {
  cluster: string
  namespace?: string
  name: string
}

export const rowRefOf = (o: ClusterObject): RowRef => ({ cluster: o.$cluster, namespace: o.metadata.namespace, name: o.metadata.name })

export const sameRow = (a: RowRef, b: RowRef) => a.cluster === b.cluster && (a.namespace ?? undefined) === (b.namespace ?? undefined) && a.name === b.name

// The rows each type's list screen (`/r/...`) last showed, in display order
// (searched, filtered, sorted), so an object opened from it steps through
// what the list showed. In memory: a reload lists the object's namespace instead.
const shown = new Map<string, RowRef[]>()

export function rememberListRows(type: string, rows: ClusterObject[]) {
  shown.set(type, rows.map(rowRefOf))
}

export function rememberedListRows(type: string): RowRef[] | undefined {
  return shown.get(type)
}
