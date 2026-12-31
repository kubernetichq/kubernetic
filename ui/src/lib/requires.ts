// Pages and widgets can depend on resource types, so the screens for a tool
// only show where the tool is installed. A type counts as installed when a
// `Cluster`'s status lists it: the cluster status controller records what
// each cluster serves.

import type { Cluster, TypeRequirement } from "@/api/idp"
import type { ListResult } from "@/api/types"

/** kubectl's name for a type: `applications.argoproj.io`, `pods` for the core group. */
export const typeName = (t: TypeRequirement) => (t.group ? `${t.resource}.${t.group}` : t.resource)

/** The inverse of `typeName`; undefined for an empty name. */
export function parseTypeName(name: string): TypeRequirement | undefined {
  const [resource, ...group] = name.trim().split(".")
  return resource ? { resource, group: group.join(".") } : undefined
}

/** Kubernetes' own groups without a dot (core, apps, batch, …): every cluster serves them, so no status lists them. */
const isCoreGroup = (group: string) => !group.includes(".")

/** The types the fleet serves. */
export interface ServedTypes {
  /** The Clusters have loaded (or failed to). */
  settled: boolean
  /**
   * Some Cluster reports its types. Unknown (no controller has run yet, or
   * the user can't read Clusters) hides nothing: showing is the safe side.
   */
  known: boolean
  names: Set<string>
}

/** What the Clusters' statuses say the fleet serves. */
export function servedTypes(clusters: Cluster[], settled: boolean): ServedTypes {
  const reported = clusters.flatMap((c) => (Array.isArray(c.status?.resourceTypes) ? [c.status.resourceTypes] : []))
  return { settled, known: reported.length > 0, names: new Set(reported.flat()) }
}

/**
 * What a list says of the clusters that serve a type (`Query.servedWith`): their
 * objects, and their errors alone. A cluster whose types aren't known is kept, as
 * `unmetRequirements` hides nothing then.
 */
export function onlyServing(list: ListResult, clusters: Cluster[], type: TypeRequirement): ListResult {
  const without = new Set(clusters.filter((c) => Array.isArray(c.status?.resourceTypes) && !c.status.resourceTypes.includes(typeName(type))).map((c) => c.metadata.name))
  return { ...list, items: list.items.filter((o) => !without.has(o.$cluster)), errors: list.errors.filter((e) => !without.has(e.cluster)) }
}

/** The types in `requires` that no cluster serves. None while that is unknown. */
export function unmetRequirements(requires: TypeRequirement[] | undefined, served: ServedTypes): TypeRequirement[] {
  if (!served.known) return []
  return (requires ?? []).filter((t) => !isCoreGroup(t.group) && !served.names.has(typeName(t)))
}
