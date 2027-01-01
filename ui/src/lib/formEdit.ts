// Saving an edit made through a Form as patches of only what the
// user changed. The form rendered `base` from the values it read back when it
// opened, and renders `next` from the values now: what differs between the two
// is the edit, and it is made on the live object. Everything else on it (what
// the form doesn't manage, what someone changed by hand since) stays as it is.

import type { K8sObject } from "@/api/types"

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** A list of objects with names, each its own (containers, ports, env): merged item by item, as Kubernetes merges them. */
const named = (v: unknown): v is Obj[] => Array.isArray(v) && v.every((x) => isObj(x) && typeof x.name === "string") && new Set(v.map((x) => x.name)).size === v.length

/**
 * `live` with the change from `base` to `next` made on it. Keys `next`
 * drops are removed, lists of named items change item by item (a sidecar
 * the form never rendered stays), anything else `next` changes is replaced.
 * An item's name changes only if the form changes it, so matching one by
 * position leaves its name as it is.
 */
export function rebase(live: unknown, base: unknown, next: unknown): unknown {
  if (same(base, next)) return live
  if (isObj(next) && isObj(live)) {
    const b = isObj(base) ? base : {}
    const out: Obj = { ...live }
    for (const k of new Set([...Object.keys(b), ...Object.keys(next)])) {
      if (!(k in next)) delete out[k]
      else out[k] = rebase(live[k], b[k], next[k])
    }
    return out
  }
  if (named(next) && named(live)) {
    const b = named(base) ? base : []
    // The live item each item the form renders changes: the one of its name, else, for an
    // object the form didn't make (its container called something else), the one where the
    // form read it from, at the same place in the list, when no rendered name claims that one.
    const names = new Set([...b, ...next].map((x) => x.name))
    const target = new Map<Obj, Obj>()
    for (const n of next) {
      const at = b.findIndex((x) => x.name === n.name)
      const t = live.find((x) => x.name === n.name) ?? (at >= 0 && live[at] && !names.has(live[at].name) ? live[at] : undefined)
      if (t && ![...target.values()].includes(t)) target.set(n, t)
    }
    const changing = new Map([...target].map(([n, t]) => [t, n]))
    const kept = live.flatMap((item) => {
      const n = changing.get(item)
      if (n) return [rebase(item, b.find((x) => x.name === n.name), n)]
      // Dropped by the form: gone from what it renders now, rendered before.
      return names.has(item.name) && !next.some((x) => x.name === item.name) ? [] : [item]
    })
    return [...kept, ...next.filter((n) => !target.has(n))]
  }
  return next
}

/** The JSON merge patch that turns `from` into `to`. Lists that differ are sent whole. */
export function mergePatchOf(from: unknown, to: unknown): Obj | undefined {
  if (!isObj(from) || !isObj(to)) return undefined
  const patch: Obj = {}
  for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (!(k in to)) patch[k] = null
    else if (same(from[k], to[k])) continue
    else if (isObj(from[k]) && isObj(to[k])) patch[k] = mergePatchOf(from[k], to[k])
    else patch[k] = to[k]
  }
  return Object.keys(patch).length ? patch : undefined
}

/** What the server keeps, never the form: left out of the result and the patch. */
function own(obj: K8sObject): K8sObject {
  const { status: _s, $cluster: _c, $builtIn: _b, $cells: _l, $printedAt: _p, ...rest } = obj as K8sObject & { status?: unknown; $cluster?: unknown; $builtIn?: unknown; $cells?: unknown; $printedAt?: unknown }
  void _s
  void _c
  void _b
  void _l
  void _p
  const { managedFields: _m, ...metadata } = rest.metadata as K8sObject["metadata"] & { managedFields?: unknown }
  void _m
  return { ...rest, metadata }
}

export type EditStep =
  /** An object the form created: patched with only what changed, `result` being what it becomes. */
  | { op: "patch"; live: K8sObject; result: K8sObject; patch?: Obj }
  /** One the edit switches on: created as rendered. */
  | { op: "create"; result: K8sObject }

/**
 * What saving an edit does to each manifest the form now renders:
 * `next[i]`, `base[i]` and `live[i]` are a template rendered now, rendered
 * when the form opened (unless it was switched off then), and the object it
 * created (if it exists). Templates switched off now are left out: their
 * objects are pruned apart.
 */
export function planEdit(next: K8sObject[], base: (K8sObject | undefined)[], live: (K8sObject | undefined)[]): EditStep[] {
  return next.flatMap((n, i): EditStep[] => {
    const obj = live[i]
    if (!obj) return [{ op: "create", result: n }]
    const current = own(obj)
    const result = rebase(current, base[i] ?? {}, n) as K8sObject
    return [{ op: "patch", live: obj, result, patch: atVersion(mergePatchOf(current, result), obj) }]
  })
}

/** Made on the object as it was read: if it changed since, the save fails rather than overwrite that. */
const atVersion = (patch: Obj | undefined, live: K8sObject) => patch && { ...patch, metadata: { ...(patch.metadata as Obj), resourceVersion: live.metadata.resourceVersion } }

const identity = (o: K8sObject) => `${o.apiVersion?.split("/").slice(0, -1).join("/")}/${o.kind}/${o.metadata?.namespace ?? ""}/${o.metadata?.name}`

/**
 * An edit's manifest, edited by hand: each object patched from what it is
 * live to what the text says (a key taken out is removed), or created when
 * it is none of the edit's objects. `steps` is the form's plan for the edit.
 */
export function planYamlEdit(edited: K8sObject[], steps: EditStep[]): EditStep[] {
  return edited.map((o): EditStep => {
    const step = steps.find((s) => s.op === "patch" && identity(s.live) === identity(o))
    if (step?.op !== "patch") return { op: "create", result: o }
    return { op: "patch", live: step.live, result: o, patch: atVersion(mergePatchOf(own(step.live), own(o)), step.live) }
  })
}
