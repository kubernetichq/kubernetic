import { useMemo } from "react"
import { useResourceLists } from "@/api/hooks"
import type { NewestObject } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { getPath } from "@/lib/path"

/** Each object `useNewest` added to, by what it made of it: what is acted on is the object alone. */
const originals = new WeakMap<ClusterObject, ClusterObject>()

/** The object a row is of, without the `$newest` beside it: what an action, an edit or a selection takes. */
export const withoutNewest = (o: ClusterObject): ClusterObject => originals.get(o) ?? o

/** Whether anything here reads `$newest`: what doesn't, lists nothing for it. */
export const readsNewest = (...parts: unknown[]): boolean => JSON.stringify(parts).includes("$newest")

/**
 * `objects` with the newest object of other types that names each, as
 * `$newest.<name>` (a view's `newest`): one list of each type for all of
 * them, where they were listed, by metadata and cells. An object with none,
 * or before that list is here, is as it was.
 */
export function useNewest(objects: ClusterObject[] | undefined, at: { cluster: string; namespace?: string }, newest: NewestObject[] | undefined): ClusterObject[] | undefined {
  // In the Studio, one may be half written.
  const wanted = useMemo(() => (objects?.length && Array.isArray(newest) ? newest.filter((n) => n?.name && n.version && n.resource && n.by) : []), [objects, newest])
  const lists = useResourceLists(wanted.map((n) => ({ cluster: at.cluster, namespace: at.namespace, group: n.group, version: n.version, resource: n.resource, metadataOnly: true })))
  const answered = lists.map((l) => l.dataUpdatedAt).join()
  // One made for an object stays the same until what it is made of changes: a row renders again only then.
  const made = useMemo(() => new WeakMap<ClusterObject, { found: (ClusterObject | undefined)[]; object: ClusterObject }>(), [])
  return useMemo(() => {
    if (!objects || !wanted.length) return objects
    const byName = wanted.map((n, i) => newestBy(lists[i].data?.items ?? [], n.by))
    return objects.map((o) => {
      const found = byName.map((m) => m.get(keyOf(o, o.metadata.name)))
      if (found.every((f) => !f)) return o
      const before = made.get(o)
      if (before && before.found.every((f, i) => f === found[i])) return before.object
      const object = { ...o, $newest: Object.fromEntries(wanted.map((n, i) => [n.name, found[i]])) } as ClusterObject
      originals.set(object, o)
      made.set(o, { found, object })
      return object
    })
    // The lists are new arrays every render: what they last answered says when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objects, answered, newest, made])
}

const keyOf = (o: ClusterObject, name: string) => `${o.$cluster}/${o.metadata.namespace ?? ""}/${name}`

function newestBy(items: ClusterObject[], by: string): Map<string, ClusterObject> {
  const out = new Map<string, ClusterObject>()
  for (const o of items) {
    const name = getPath(o, by)
    if (typeof name !== "string" || !name) continue
    // One that is cluster-wide (a ClusterWorkflowTemplate) is named from any namespace.
    for (const key of new Set([keyOf(o, name), `${o.$cluster}//${name}`])) {
      const other = out.get(key)
      if (!other || (o.metadata.creationTimestamp ?? "") > (other.metadata.creationTimestamp ?? "")) out.set(key, o)
    }
  }
  return out
}
