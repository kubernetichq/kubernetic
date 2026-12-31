import type { Owned } from "@/api/idp"
import type { ClusterObject, ListResult } from "@/api/types"
import { matchesWhere } from "./where"

const ownedByAny = (o: ClusterObject, uids: ReadonlySet<string>) => !!o.metadata.ownerReferences?.some((r) => uids.has(r.uid))

/**
 * The objects of `list` an object owns (`Query.ownedBy`): by itself, or
 * through one of `between` it owns, those of them that match.
 */
export function ownedOnly(list: ListResult, between: ListResult | undefined, by: Owned): ListResult {
  const uids = new Set([by.uid])
  for (const o of between?.items ?? []) if (o.metadata.uid && ownedByAny(o, new Set([by.uid])) && matchesWhere(o, by.through?.where)) uids.add(o.metadata.uid)
  return { ...list, items: list.items.filter((o) => ownedByAny(o, uids)) }
}
