// Editing an existing object with a Form: the form that created it
// (every manifest a form renders carries FORM_ANNOTATION, and the first
// manifest is the form's primary object), else the one creating its type.
// Saving patches only what the user changes (`formEdit.ts`).
//
// The form's fields are read
// back from the live objects it renders, by following the manifest templates
// in reverse. `name: "{{values.name}}"` means the `name` field lives at
// `metadata.name`; `"payments-pr-{{values.pr}}"` means it is what follows
// that prefix; `"{{values.namespaces[*].name}}"` means each value there is
// the `name` of one of the `namespaces`; `$when: "{{values.expose}}"` means `expose` is whether that
// object exists.

import { parse, stringify } from "yaml"
import type { FieldSpec, Form, Where } from "@/api/idp"
import type { K8sObject } from "@/api/types"
import { isAnyResource } from "./anyType"
import { parseApiVersion } from "./k8s"
import { getPath } from "./path"
import { sealedValueOf } from "./seal"

type Values = Record<string, unknown>

/** Names the Form that created an object. Stamped on every manifest a form renders. */
export const FORM_ANNOTATION = "portal.kubernetic.com/form"

export function formOf(obj: K8sObject | undefined): string | undefined {
  return obj?.metadata?.annotations?.[FORM_ANNOTATION]
}

/** Label and annotation keys under `kubernetes.io` or `kubernetic.com` (and their subdomains). */
const SYSTEM_KEY = /^([\w-]+\.)*(kubernetes\.io|kubernetic\.com)\//

const ONLY_VALUE =/^\{\{\s*values\.([\w-]+)\s*\}\}$/
/** One field of each of a list's items, for a manifest's list of plain values: `{{values.namespaces[*].name}}`. */
const EACH_VALUE = /^\{\{\s*values\.([\w-]+)\[\*\]\.([\w-]+)\s*\}\}$/
const VALUE_REF = /\{\{\s*values\.([\w-]+)\s*\}\}/g
const ANY_REF = /\{\{[^}]*\}\}/g

interface Binding {
  path: string
  /** Literal text around the placeholder, for `prefix-{{values.x}}-suffix`. */
  prefix: string
  suffix: string
  /** Each value at `path` is this field of one of the list's items. */
  each?: string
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
    const each = EACH_VALUE.exec(tpl.trim())
    if (each) return void out.set(each[1], [...(out.get(each[1]) ?? []), { path, prefix: "", suffix: "", each: each[2] }])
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

/** Whether the form's primary object is of `kind`: it names it, or creates any of its target's group (a kind the user picks, `target.resource: "*"`). */
export function createsKind(form: Form, kind: string): boolean {
  const tpl = form.spec.resources[0]
  return tpl?.kind === kind || (!!form.spec.target && isAnyResource(form.spec.target) && !!tpl && refsIn(tpl.kind).length > 0)
}

/**
 * Whether `obj` is the primary object of an instance of `form`: created by
 * it, and of the kind of its first manifest. A Service the form created
 * alongside a Deployment is edited through the Deployment, never on its own.
 */
export function isPrimaryOf(form: Form, obj: K8sObject): boolean {
  const tpl = form.spec.resources[0]
  return !!tpl && formOf(obj) === form.metadata.name && createsKind(form, obj.kind) && parseApiVersion(tpl.apiVersion).group === parseApiVersion(obj.apiVersion).group
}

/** Fields that decide what and where the primary object is: its kind, where that is picked, and where it lives. Changing them would make a different object, so edits lock them. */
export function placementFields(form: Form): Set<string> {
  const tpl = form.spec.resources[0]
  return new Set([...refsIn(form.spec.cluster), ...refsIn(tpl?.kind), ...refsIn(tpl?.metadata?.name), ...refsIn(tpl?.metadata?.generateName), ...refsIn(tpl?.metadata?.namespace)])
}

function coerce(field: FieldSpec, v: unknown): unknown {
  if (v === undefined || v === null) return field.type === "boolean" ? false : undefined
  switch (field.type) {
    case "number": {
      const n = Number(v)
      return Number.isNaN(n) ? undefined : n
    }
    case "boolean":
      // At an object the field switches on (its `$when`), whether there is one.
      return v === true || v === "true" || typeof v === "object"
    case "keyvalue": {
      if (typeof v !== "object") return undefined
      // Keys Kubernetes or the IDP set (the form's own stamp, `deployment.kubernetes.io/revision`, …)
      // aren't the user's to edit. Leaving them out is safe: saving patches only the keys the user changed.
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k]) => !SYSTEM_KEY.test(k)))
    }
    case "list":
      return Array.isArray(v) ? structuredClone(v) : undefined
    default:
      if (field.format === "yaml") return stringify(v, { lineWidth: 0 })
      return typeof v === "object" ? JSON.stringify(v) : String(v)
  }
}

/** The values manifests are rendered from: those typed as YAML (`format: yaml`) as what they say, none while they don't parse. */
export function parsedValues(form: Form, values: Values): Values {
  const yaml = form.spec.fields.filter((f) => f.format === "yaml")
  if (!yaml.length) return values
  return { ...values, ...Object.fromEntries(yaml.map((f) => [f.name, yamlValue(values[f.name])])) }
}

function yamlValue(text: unknown): unknown {
  if (typeof text !== "string" || !text.trim()) return undefined
  try {
    return parse(text) ?? undefined
  } catch {
    return undefined
  }
}

/** Where YAML has a key with nothing after it (`batch:`), a null, which the API drops: the key goes, not only its value. */
function emptyAt(v: unknown, path = ""): string | undefined {
  if (v === null) return path
  if (typeof v !== "object") return undefined
  const at = (k: string) => (Array.isArray(v) ? `${path}[${k}]` : path ? `${path}.${k}` : k)
  for (const [k, x] of Object.entries(v)) {
    const found = emptyAt(x, at(k))
    if (found) return found
  }
}

/** Why text isn't the fields a `format: yaml` field takes, if it isn't. */
export function yamlError(text: string): string | undefined {
  try {
    const v = parse(text) as unknown
    if (v != null && (typeof v !== "object" || Array.isArray(v))) return "Must be fields, a `key: value` a line."
    const empty = v == null ? undefined : emptyAt(v)
    return empty && `${empty} has no value, so it would be left out: write {} for one with no settings.`
  } catch (e) {
    return (e as Error).message.split("\n")[0].replace(/:$/, "")
  }
}

function extract(obj: K8sObject, b: Binding): unknown {
  // A form edit reads back what it wrote, a Secret's values too: one of the two places they're read.
  const v = getPath(obj, b.path, { secretData: true })
  if (b.each) return Array.isArray(v) ? v.map((x) => ({ [b.each!]: x })) : undefined
  if (!b.prefix && !b.suffix) return v
  if (typeof v !== "string" || !v.startsWith(b.prefix) || !v.endsWith(b.suffix) || v.length < b.prefix.length + b.suffix.length) return undefined
  return v.slice(b.prefix.length, v.length - b.suffix.length)
}

/**
 * The values that would render the live objects. `live[i]` is the object
 * template `i` renders, or undefined when it doesn't exist (or wasn't
 * fetched); `live[0]` is the primary object being edited. Fields no live
 * object tells anything about are returned in `unknown`; the caller keeps
 * their defaults.
 */
export function valuesFromObjects(form: Form, live: (K8sObject | undefined)[], cluster: string): { values: Values; unknown: string[] } {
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
    if (f.type === "sealed") {
      // Its keys and scope; the values stay as they are sealed, unless they are replaced.
      values[f.name] = sealedValueOf(live[form.spec.resources.findIndex((r) => r.kind === "SealedSecret")])
      continue
    }
    if (f.path) {
      values[f.name] = coerce(f, getPath(live[0], f.path, { secretData: true }))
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
    const toggledBy = (when: unknown) => (Array.isArray(when) ? when.some((w: Where) => w.path === `values.${f.name}`) : typeof when === "string" && ONLY_VALUE.exec(when.trim())?.[1] === f.name)
    const toggles = form.spec.resources.findIndex((tpl) => toggledBy(tpl.$when))
    // Only an object this form created says the toggle was on; one made by hand under the same name doesn't.
    if (f.type === "boolean" && toggles >= 0) values[f.name] = formOf(live[toggles]) === form.metadata.name
    else unknown.push(f.name)
  }
  return { values, unknown }
}

/** Whether a rendered manifest template is switched on (`$when` absent or truthy). */
export function isEnabled(rendered: K8sObject): boolean {
  return !("$when" in rendered) || (rendered.$when !== false && rendered.$when !== "false" && rendered.$when !== undefined && rendered.$when !== "")
}

/**
 * Leaves out the parts of a rendered manifest that are switched off: an object
 * inside it with a `$when` of its own (a `secretRef` with no name to give),
 * as `$when` beside `kind` leaves out the whole of one. The top's own stays.
 */
export function dropSwitchedOff<T>(value: T, top = true): T {
  if (Array.isArray(value)) return value.map((v) => dropSwitchedOff(v, false)) as T
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([k, v]) => {
      if (k === "$when") return top ? [[k, v]] : []
      return v && typeof v === "object" && !Array.isArray(v) && !isEnabled(v as K8sObject) ? [] : [[k, dropSwitchedOff(v, false)]]
    }),
  ) as T
}

/**
 * Companions to delete when saving an edit: objects this form created whose
 * `$when` is now off (e.g. "Expose with a Service" turned off). An object
 * that exists under the same name but wasn't created by the form is left alone.
 */
export function prunable(form: Form, rendered: K8sObject[], live: (K8sObject | undefined)[]): K8sObject[] {
  return rendered.flatMap((r, i) => {
    const obj = live[i]
    return i > 0 && !isEnabled(r) && obj && formOf(obj) === form.metadata.name ? [obj] : []
  })
}
