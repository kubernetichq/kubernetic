import { useMemo } from "react"
import { useDiscovery, useResources } from "@/api/hooks"
import type { RelatedObject } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { refAt, resolveReference, type ObjectReference } from "@/lib/reference"
import { renderStrict } from "@/lib/template"

const gone = (e: unknown) => [403, 404].includes((e as { status?: number } | null)?.status ?? 0)

/**
 * The object with what its view's `related` names beside it, as `$related`:
 * what the summary and the widgets of its page read. The object itself, with
 * no `$related`, until each has answered; one that isn't there, or that the
 * user may not read, is left out of it. Only for showing: never save it.
 */
export function useRelated<T extends ClusterObject | undefined>(obj: T, related: RelatedObject[] | undefined): T {
  const wanted = obj && related?.length ? related : undefined
  const discovery = useDiscovery(wanted ? obj!.$cluster : undefined)
  const refs = (wanted ?? []).map((r) => {
    if (r.named) {
      const { value: name, missing } = renderStrict(r.named, obj)
      return missing.length ? undefined : resolveReference(discovery.data, obj!, { name }, r.refType)
    }
    const at = refAt(obj!, r.ref)
    return at && typeof at === "object" && !Array.isArray(at) ? resolveReference(discovery.data, obj!, at as ObjectReference, r.refType) : undefined
  })
  const results = useResources(refs)
  const settled = !!wanted && !discovery.isPending && results.every((r, i) => !refs[i] || !r.isPending)
  const found = results.map((r) => (gone(r.error) ? undefined : r.data))
  return useMemo(
    () => (settled ? { ...obj!, $related: Object.fromEntries(wanted!.flatMap((r, i) => (found[i] ? [[r.name, found[i]]] : []))) } : obj),
    // `found` is a new array every render; the objects in it change only when one does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [obj, wanted, settled, ...found],
  ) as T
}
