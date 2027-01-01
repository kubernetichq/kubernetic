import { toast } from "sonner"
import type { K8sObject, ResourceType } from "@/api/types"
import { typeOfObject } from "@/lib/k8s"
import { paths } from "@/lib/routing"

/** Longer than a toast that only tells: there is something to click. */
const OFFERED_MS = 10_000

/**
 * Says what was created, with "Open" to go to it. Of several, that is the
 * first of the type asked for (`main`: a database, not the namespace made with
 * it), else the first the cluster serves. Discovery may not know a type yet
 * (its CRD was just created): then it only tells. The toaster is outside the
 * router, so it takes the caller's `navigate`, never a `Link`.
 */
export function toastCreated({
  title,
  description,
  cluster,
  objects,
  types,
  main,
  navigate,
}: {
  title: string
  description?: string
  cluster: string
  objects: K8sObject[]
  types: ResourceType[] | undefined
  main?: { group: string; resource: string }
  navigate: (path: string) => void
}) {
  const known = objects.flatMap((obj) => {
    const type = typeOfObject(types, obj)
    return type ? [{ obj, type }] : []
  })
  const to = known.find(({ type }) => type.group === main?.group && type.resource === main.resource) ?? known[0]
  toast.success(title, {
    description,
    ...(to && {
      duration: OFFERED_MS,
      action: { label: "Open", onClick: () => navigate(paths.objectOf({ cluster, group: to.type.group, version: to.type.version, resource: to.type.resource }, to.obj)) },
    }),
  })
}
