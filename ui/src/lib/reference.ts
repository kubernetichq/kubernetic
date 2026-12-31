import type { ClusterObject, K8sObject, ObjectRef, ResourceType } from "@/api/types"
import { parseApiVersion } from "./k8s"
import { getPath } from "./path"
import { pathValues } from "./quantity"

/** A reference to another object, as a spec writes one (`scaleTargetRef`, `involvedObject`): by `apiVersion`, or by its group alone, as `group` (`nodeClassRef`) or `apiGroup` (Cluster API's `infrastructureRef`). */
export type ObjectReference = { apiVersion?: string; group?: string; apiGroup?: string; kind?: string; namespace?: string; name?: string }

/** What is at a `ref`: of several paths (`a ?? b`), the first that holds something; `.` is `obj` itself. */
export function refAt(obj: K8sObject, ref: string | undefined): unknown {
  for (const path of ref?.split("??").map((p) => p.trim()) ?? []) {
    const at = path === "." ? obj : path.includes("[*]") ? pathValues(obj, path) : getPath(obj, path)
    if (at != null) return at
  }
}

/**
 * The object a reference names, on the cluster of `at` (the object holding
 * it): its type is found by kind among those the cluster serves, `fallback`'s
 * where it names none, and `at`'s namespace stands in for one left out.
 * Nothing while the cluster serves no such kind.
 */
export function resolveReference(types: ResourceType[] | undefined, at: ClusterObject, target: ObjectReference | undefined, fallback?: { group: string; kind: string }): ObjectRef | undefined {
  const group = target?.apiVersion ? parseApiVersion(target.apiVersion).group : (target?.group ?? target?.apiGroup ?? fallback?.group ?? "")
  const kind = target?.kind ?? fallback?.kind
  const t = target?.name && kind ? types?.find((x) => x.group === group && x.kind === kind) : undefined
  if (!t || !target?.name) return undefined
  return { cluster: at.$cluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? target.namespace || at.metadata?.namespace : undefined, name: target.name }
}
