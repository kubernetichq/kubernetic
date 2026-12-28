import type { ClusterObject } from "@/api/types"

export interface RowRef {
  cluster: string
  namespace?: string
  name: string
  /** In a list of every type of a group (`resource: "*"`), which it is of. */
  kind?: string
}

export const rowRefOf = (o: ClusterObject, kind = false): RowRef => ({ cluster: o.$cluster, namespace: o.metadata.namespace, name: o.metadata.name, ...(kind ? { kind: o.kind } : {}) })

export const sameRow = (a: RowRef, b: RowRef) => a.cluster === b.cluster && (a.namespace ?? undefined) === (b.namespace ?? undefined) && a.name === b.name && a.kind === b.kind

/** Where a list screen was: its cluster (`*` for every one) and namespace ("" for all). */
export interface ListPlace {
  cluster: string
  namespace: string
}

// The rows each type's list screen (`/r/...`) last showed, in display order
// (searched, filtered, sorted), and where it was, so an object opened from it
// steps through what the list showed and goes back to it. In memory: a reload
// lists the object's namespace instead.
const shown = new Map<string, { place: ListPlace; rows: RowRef[] }>()

export function rememberListRows(type: string, place: ListPlace, rows: ClusterObject[]) {
  shown.set(type, { place, rows: rows.map((o) => rowRefOf(o)) })
}

export function rememberedListRows(type: string): { place: ListPlace; rows: RowRef[] } | undefined {
  return shown.get(type)
}
