import type { Coverage } from "@/api/idp"
import type { ClusterObject, ListResult } from "@/api/types"
import { glob } from "./access"
import { getPath } from "./path"
import { matchesWhere } from "./where"

const namesAt = (obj: ClusterObject, path: string | undefined): string[] => {
  const v = path ? getPath(obj, path) : undefined
  return Array.isArray(v) ? v.map(String) : v === undefined || v === null || v === "" ? [] : [String(v)]
}

/** Whether `by` covers an object of this name: named, or matched by a glob, and not left out. */
export function covers(by: ClusterObject, name: string, c: Coverage): boolean {
  const includes = namesAt(by, c.includes)
  return (!includes.length || includes.some((p) => glob(p, name))) && !namesAt(by, c.excludes).some((p) => glob(p, name))
}

/**
 * The objects of `list` that none of `covering` covers, each in its own
 * cluster (`Query.uncoveredBy`). Those of a cluster that didn't answer for
 * the covering type are left out: it doesn't serve it, the user may not list
 * it there, or it failed (which is among the errors), so nothing says what
 * is covered there.
 */
export function uncovered(list: ListResult, covering: ListResult, c: Coverage): ListResult {
  const byCluster = new Map<string, ClusterObject[]>()
  for (const o of covering.items) if (matchesWhere(o, c.where)) byCluster.set(o.$cluster, [...(byCluster.get(o.$cluster) ?? []), o])
  const failed = new Set(list.errors.map((e) => e.cluster))
  return {
    ...list,
    items: list.items.filter((o) => o.$cluster in covering.resourceVersions && !c.ignore?.some((p) => glob(p, o.metadata.name)) && !byCluster.get(o.$cluster)?.some((by) => covers(by, o.metadata.name, c))),
    errors: [...list.errors, ...covering.errors.filter((e) => !failed.has(e.cluster))],
  }
}
