// Editing an existing object with a ResourceForm: the form's fields are read
// back from the live objects it renders, by following the manifest templates
// in reverse. `name: "{{values.name}}"` means the `name` field lives at
// `metadata.name`; `"payments-pr-{{values.pr}}"` means it is what follows
// that prefix; `$when: "{{values.expose}}"` means `expose` is whether that
// object exists.

import type { FieldSpec, ResourceForm } from "@/api/idp"
import type { K8sObject } from "@/api/types"
import { parseApiVersion } from "./k8s"
import { getPath } from "./path"

type Values = Record<string, unknown>

const ONLY_VALUE = /^\{\{\s*values\.([\w-]+)\s*\}\}$/
const VALUE_REF = /\{\{\s*values\.([\w-]+)\s*\}\}/g
const ANY_REF = /\{\{[^}]*\}\}/g

interface Binding {
  path: string
  /** Literal text around the placeholder, for `prefix-{{values.x}}-suffix`. */
  prefix: string
  suffix: string
}

function join(path: string, key: string | number): string {
  if (typeof key === "number") return `${path}[${key}]`
  if (!/^[\w-]+$/.test(key)) return `${path}["${key}"]`
  return path ? `${path}.${key}` : key
}

/** Every place a template puts a field's value on its own (possibly with literal text around it). */
function collect(tpl: unknown, path: string, out: Map<string, Binding[]>) {
  if (typeof tpl === "string") {
    const refs = tpl.match(ANY_REF) ?? []
    const ref = refs.length === 1 ? refs[0] : undefined
    const m = ref && ONLY_VALUE.exec(ref)
    if (!ref || !m) return
    const at = tpl.indexOf(ref)
    out.set(m[1], [...(out.get(m[1]) ?? []), { path, prefix: tpl.slice(0, at), suffix: tpl.slice(at + ref.length) }])
  } else if (Array.isArray(tpl)) {
    tpl.forEach((v, i) => collect(v, join(path, i), out))
  } else if (tpl && typeof tpl === "object") {
    for (const [k, v] of Object.entries(tpl)) if (k !== "$when") collect(v, join(path, k), out)
  }
}

function refsIn(tpl: unknown): string[] {
  return typeof tpl === "string" ? [...tpl.matchAll(VALUE_REF)].map((m) => m[1]) : []
}

/** Index of the manifest template that renders objects like `obj`: the form's primary resource. */
export function primaryIndex(form: ResourceForm, obj: Pick<K8sObject, "apiVersion" | "kind">): number {
  const { group } = parseApiVersion(obj.apiVersion)
  return form.spec.resources.findIndex((r) => r.kind === obj.kind && parseApiVersion(r.apiVersion).group === group)
}

/** Fields that decide where the object lives. Changing them would make a different object, so edits lock them. */
export function placementFields(form: ResourceForm, obj: Pick<K8sObject, "apiVersion" | "kind">): Set<string> {
  const tpl = form.spec.resources[primaryIndex(form, obj)]
  return new Set([...refsIn(form.spec.cluster), ...refsIn(tpl?.metadata?.name), ...refsIn(tpl?.metadata?.namespace)])
}

function coerce(field: FieldSpec, v: unknown): unknown {
  if (v === undefined || v === null) return field.type === "boolean" ? false : undefined
  switch (field.type) {
    case "number": {
      const n = Number(v)
      return Number.isNaN(n) ? undefined : n
    }
    case "boolean":
      return v === true || v === "true"
    case "keyvalue":
      return typeof v === "object" ? v : undefined
    default:
      return typeof v === "object" ? JSON.stringify(v) : String(v)
  }
}

function extract(obj: K8sObject, b: Binding): unknown {
  const v = getPath(obj, b.path)
  if (!b.prefix && !b.suffix) return v
  if (typeof v !== "string" || !v.startsWith(b.prefix) || !v.endsWith(b.suffix) || v.length < b.prefix.length + b.suffix.length) return undefined
  return v.slice(b.prefix.length, v.length - b.suffix.length)
}

/**
 * The values that would render the live objects. `live[i]` is the object
 * template `i` renders, or undefined when it doesn't exist (or wasn't
 * fetched); `primary` is the index of the object being edited. Fields no
 * live object tells anything about are returned in `unknown`; the caller
 * keeps their defaults.
 */
export function valuesFromObjects(form: ResourceForm, live: (K8sObject | undefined)[], primary: number, cluster: string): { values: Values; unknown: string[] } {
  const bindings = form.spec.resources.map((tpl) => {
    const out = new Map<string, Binding[]>()
    collect(tpl, "", out)
    return out
  })
  const clusterField = ONLY_VALUE.exec(form.spec.cluster.trim())?.[1]
  const values: Values = {}
  const unknown: string[] = []
  for (const f of form.spec.fields) {
    if (f.name === clusterField) {
      values[f.name] = cluster
      continue
    }
    if (f.path) {
      values[f.name] = coerce(f, getPath(live[primary], f.path))
      continue
    }
    // The first live object that places the field and has a value for it wins.
    let seen = false
    let value: unknown
    for (let i = 0; i < live.length && value === undefined; i++) {
      const obj = live[i]
      for (const b of (obj && bindings[i].get(f.name)) || []) {
        seen = true
        value = extract(obj!, b)
        if (value !== undefined) break
      }
    }
    if (seen) {
      values[f.name] = coerce(f, value)
      continue
    }
    const toggles = form.spec.resources.findIndex((tpl) => typeof tpl.$when === "string" && ONLY_VALUE.exec(tpl.$when.trim())?.[1] === f.name)
    if (f.type === "boolean" && toggles >= 0) values[f.name] = !!live[toggles]
    else unknown.push(f.name)
  }
  return { values, unknown }
}
