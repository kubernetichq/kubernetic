import { creatable, forbiddenCreate, type ActionSpec } from "@/api/idp"
import type { ClusterObject, K8sObject, ResourceType } from "@/api/types"
import { parseApiVersion, typeOfObject } from "./k8s"
import { renderDeep } from "./template"

/**
 * What running an action sends, rendered against its object: a merge patch
 * of the object, or an object to create beside it. Shown before it runs, and
 * what runs, so the two never differ. An action is written by whoever edits
 * views and runs as whoever clicks it: `refusal` says why one may not run.
 */
export type ActionPlan =
  | { op: "patch"; body: Record<string, unknown>; summary: string; refusal?: undefined }
  | { op: "create"; manifest: K8sObject; summary: string; refusal?: string }

/** A kind as kubectl names a type: Job.batch, or Secret for the core group. */
const kindLabel = (group: string, kind: string) => (group ? `${kind}.${group}` : kind)

/** The paths a merge patch sets, as a template reads them: `spec.suspend`, `metadata.annotations["a/b"]`. */
export function patchPaths(patch: unknown, prefix = ""): string[] {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return prefix ? [prefix] : []
  return Object.entries(patch).flatMap(([k, v]) => {
    const key = /^[A-Za-z_$][\w$]*$/.test(k) ? (prefix ? `${prefix}.${k}` : k) : `${prefix}[${JSON.stringify(k)}]`
    return patchPaths(v, key)
  })
}

/**
 * `ctx` is what the action's templates read (the object, `user`, `now`,
 * `inputs`); `types` the cluster's discovery, which says whether what it
 * creates is namespaced (undefined while it loads).
 */
export function planAction(action: ActionSpec, obj: ClusterObject, cluster: string, ctx: Record<string, unknown>, types: ResourceType[] | undefined): ActionPlan {
  // The summary says only what changes: the dialog's title names the object, and
  // the screen its cluster and namespace, which an action never leaves.
  if (!action.create) {
    const body = renderDeep(action.patch ?? {}, ctx)
    const paths = patchPaths(body)
    return { op: "patch", body, summary: paths.length ? `Changes ${paths.join(", ")}` : "Changes nothing" }
  }
  const manifest = renderDeep(action.create, ctx) as unknown as K8sObject
  const group = parseApiVersion(String(manifest.apiVersion ?? "")).group
  const kind = String(manifest.kind ?? "")
  const label = kindLabel(group, kind)
  const named = manifest.metadata?.name || (manifest.metadata?.generateName ? `${manifest.metadata.generateName}…` : "")
  const ns = obj.metadata.namespace
  const plan = (refusal?: string): ActionPlan => ({ op: "create", manifest, refusal, summary: `Creates ${kind}${named ? ` ${named}` : ""}` })
  if (forbiddenCreate({ group, kind })) return plan(`An action may never create ${label}: RBAC objects, Secrets and ServiceAccounts would act for, or with, whoever runs it.`)
  if (!creatable({ group, kind })) return plan(`${label} isn't one of the kinds the portal's config lets actions create (actions.create).`)
  if (!ns) return plan(`An action creates only in its object's own namespace, and ${obj.kind} ${obj.metadata.name} has none.`)
  const asked = manifest.metadata?.namespace
  if (asked && asked !== ns) return plan(`It names namespace ${asked}, but an action creates only in its object's own (${ns}).`)
  manifest.metadata = { ...manifest.metadata, namespace: ns }
  if (!types) return plan(`Looking up ${label} in ${cluster}…`)
  const type = typeOfObject(types, manifest)
  if (!type) return plan(`${cluster} doesn't serve ${label}.`)
  if (!type.namespaced) return plan(`${label} is cluster-wide, and an action creates only in its object's own namespace.`)
  return plan()
}
