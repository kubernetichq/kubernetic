import { creatable, forbiddenCreate, type ActionShare, type ActionSpec } from "@/api/idp"
import type { ClusterObject, K8sObject, ObjectRef, ResourceType } from "@/api/types"
import { mergePatchOf } from "./formEdit"
import { dropSwitchedOff } from "./formValues"
import { parseApiVersion, typeOfObject } from "./k8s"
import { getPath, pathKeys } from "./path"
import { renderDeep } from "./template"
import { matchesWhere } from "./where"

/** An object the action annotates before it patches its own (`ActionSpec.before`). */
export interface PlannedPatch {
  /** How it reads: `GitRepository flux-system/fleet`. */
  label: string
  kind: string
  ref: ObjectRef
  namespaced: boolean
  body: Record<string, unknown>
}

/**
 * What running an action sends, rendered against its object: merge patches
 * of the object (`body`) then of its `status`, either or both,
 * after those of what it annotates `before`, or an object to
 * create beside it. Shown before it runs, and what runs, so the two never
 * differ. An action is written by whoever edits views and runs as whoever
 * clicks it: `refusal` says why one may not run.
 */
export type ActionPlan =
  | { op: "patch"; status?: Record<string, unknown>; body?: Record<string, unknown>; before: PlannedPatch[]; refusal?: string }
  | { op: "create"; manifest: K8sObject; refusal?: string }

/** The action's `patch`, rendered: none when its `$when` is off, nor any part of it whose own is. */
const patchOf = (action: ActionSpec, ctx: Record<string, unknown>) => dropSwitchedOff({ patch: action.patch && renderDeep(action.patch, ctx) }).patch

/** Whether running it changes the object beside its status, which RBAC grants apart. */
export const changesObject = (action: ActionSpec, ctx: Record<string, unknown>) => !action.status || !!action.replace || !!action.share || !!patchOf(action, ctx)

/** A kind as kubectl names a type: Job.batch, or Secret for the core group. */
const kindLabel = (group: string, kind: string) => (group ? `${kind}.${group}` : kind)

/**
 * `ctx` is what the action's templates read (the object, `user`, `now`,
 * `inputs`, `picked`); `types` the cluster's discovery, which says whether what it
 * creates is namespaced (undefined while it loads).
 */
export function planAction(action: ActionSpec, obj: ClusterObject, cluster: string, ctx: Record<string, unknown>, types: ResourceType[] | undefined): ActionPlan {
  if (!action.create) {
    const { before, refusal } = planBefore(action, obj, cluster, ctx, types)
    const status = action.status && renderDeep(action.status, ctx)
    const patch = patchOf(action, ctx)
    if (action.share) {
      const shared = planShare(action.share, obj, ctx)
      return { op: "patch", status, body: { ...patch, ...shared.body }, before, refusal: refusal ?? shared.refusal }
    }
    if (!action.replace) return { op: "patch", status, body: patch ?? (status ? undefined : {}), before, refusal }
    const replaced = planReplace(action.replace, obj, ctx)
    return { op: "patch", status, body: { ...patch, ...replaced.body }, before, refusal: refusal ?? replaced.refusal }
  }
  const manifest = renderDeep(action.create, ctx) as unknown as K8sObject
  const group = parseApiVersion(String(manifest.apiVersion ?? "")).group
  const kind = String(manifest.kind ?? "")
  const label = kindLabel(group, kind)
  const ns = obj.metadata.namespace
  const plan = (refusal?: string): ActionPlan => ({ op: "create", manifest, refusal })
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

/** The merge patch that gives one of a list's items a share of 100, the others sharing the rest as they do now. */
function planShare(spec: ActionShare, obj: ClusterObject, ctx: Record<string, unknown>): { body?: Record<string, unknown>; refusal?: string } {
  const keys = pathKeys(spec.path)
  if (!keys) return { refusal: `${spec.path} is no path an action can set.` }
  const to = renderDeep(spec.to, ctx)
  if (Object.keys(to).length !== Object.keys(spec.to).length) return { refusal: "Nothing is picked to give a share to." }
  const give = Number(renderDeep(spec.give, ctx))
  if (!Number.isInteger(give) || give < 0 || give > 100) return { refusal: "A share is a whole number from 0 to 100." }

  const now = getPath(obj, spec.from ?? spec.path)
  const items = (Array.isArray(now) ? (now as Record<string, unknown>[]) : []).map((item) => ({ item, share: Number(item[spec.amount] ?? 0) }))
  const isTo = ({ item }: { item: Record<string, unknown> }) => Object.entries(to).every(([k, v]) => item[k] === v)
  // Of several like it (a tag's beside the one with the traffic), the one with most gets it all.
  const target = items.filter(isTo).sort((a, b) => b.share - a.share)[0]
  const others = items.filter((x) => !isTo(x))
  const total = others.reduce((n, x) => n + x.share, 0)
  const rest = 100 - give
  if (rest && !total) return { refusal: `Nothing else has a share to take the other ${rest}%.` }
  // Whole numbers that still add up: what rounding down leaves goes to those it took most from.
  const parts = others.map((x) => (total ? (x.share * rest) / total : 0))
  const shares = parts.map(Math.floor)
  const byLoss = parts.map((p, i) => ({ i, lost: p - Math.floor(p) })).sort((a, b) => b.lost - a.lost)
  for (let left = rest - shares.reduce((n, s) => n + s, 0), i = 0; left > 0; left--, i++) shares[byLoss[i].i]++

  const shareOf = (x: (typeof items)[number]) => (x === target ? give : isTo(x) ? 0 : shares[others.indexOf(x)])
  const list = [...(target ? [] : [{ item: to, share: 0 }]), ...items].flatMap((x) => {
    const share = x.item === to ? give : shareOf(x)
    if (!share && !(spec.keep && x.item[spec.keep])) return []
    const left = Object.entries(x.item).filter(([k]) => k !== spec.amount && !spec.without?.some((w) => w.field === k && matchesWhere(x.item, w.when)))
    return [{ ...Object.fromEntries(left), [spec.amount]: share }]
  })
  return { body: keys.reduceRight<unknown>((inner, k) => ({ [k]: inner }), list) as Record<string, unknown> }
}

/** The merge patch that makes the field at `path` what `with` says: what differs, and null for what that doesn't have. */
function planReplace(spec: NonNullable<ActionSpec["replace"]>, obj: ClusterObject, ctx: Record<string, unknown>): { body?: Record<string, unknown>; refusal?: string } {
  const keys = pathKeys(spec.path)
  if (!keys) return { refusal: `${spec.path} is no path an action can set.` }
  const next = structuredClone(renderDeep<unknown>(spec.with, ctx))
  if (!next || typeof next !== "object" || Array.isArray(next)) return { refusal: `Nothing is picked to take ${spec.path} from.` }
  for (const path of spec.without ?? []) {
    const at = pathKeys(path)
    const last = at?.pop()
    const holder = at?.length ? getPath(next, at.map((k) => `["${k}"]`).join("")) : next
    if (last && holder && typeof holder === "object") delete (holder as Record<string, unknown>)[last]
  }
  const patch = mergePatchOf(getPath(obj, spec.path) ?? {}, next)
  // That already: what was asked for holds, so it goes through, changing nothing.
  if (!patch) return {}
  return { body: keys.reduceRight<Record<string, unknown>>((inner, k) => ({ [k]: inner }), patch) }
}

/**
 * What the action annotates first, in its order. Only ever annotations,
 * whatever the view says (its `ref` and `annotations` are all that is read),
 * and never of what an action may not create.
 */
function planBefore(action: ActionSpec, obj: ClusterObject, cluster: string, ctx: Record<string, unknown>, types: ResourceType[] | undefined): { before: PlannedPatch[]; refusal?: string } {
  const before: PlannedPatch[] = []
  for (const step of action.before ?? []) {
    if (!matchesWhere(obj, step.when)) continue
    const ref = renderDeep(step.ref, ctx)
    const group = String(ref.group ?? "")
    const kind = String(ref.kind ?? "")
    const name = String(ref.name ?? "")
    const label = kindLabel(group, kind)
    if (!kind || !name) return { before, refusal: `${obj.kind} ${obj.metadata.name} doesn't say which object to annotate first.` }
    if (forbiddenCreate({ group, kind })) return { before, refusal: `An action may never change ${label} beside its own object.` }
    if (!types) return { before, refusal: `Looking up ${label} in ${cluster}…` }
    const t = types.find((x) => x.group === group && x.kind === kind)
    if (!t) return { before, refusal: `${cluster} doesn't serve ${label}.` }
    const namespace = t.namespaced ? String(ref.namespace || obj.metadata.namespace || "") : undefined
    before.push({
      label: `${kind} ${namespace ? `${namespace}/` : ""}${name}`,
      kind,
      ref: { cluster, group, version: t.version, resource: t.resource, namespace, name },
      namespaced: t.namespaced,
      body: { metadata: { annotations: renderDeep(step.annotations ?? {}, ctx) } },
    })
  }
  return { before }
}
