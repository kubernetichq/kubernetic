import type { Where } from "@/api/idp"
import { getPath } from "./path"
import { pathValues } from "./quantity"
import { matchesWhere } from "./where"

const WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/
const ANY = /\{\{\s*([^}]+?)\s*\}\}/g

function literal(s: string): { ok: true; value: unknown } | { ok: false } {
  const t = s.trim()
  if (/^(['"]).*\1$/.test(t)) return { ok: true, value: t.slice(1, -1) }
  if (/^-?\d+(\.\d+)?$/.test(t)) return { ok: true, value: Number(t) }
  if (t === "true" || t === "false") return { ok: true, value: t === "true" }
  return { ok: false }
}

/** The value at `path`; a `[*]` in it reads a list, as a column's does (`values.namespaces[*].name`), and over nothing is nothing. */
function read(ctx: unknown, path: string): unknown {
  if (!path.includes("[*]")) return getPath(ctx, path)
  const values = pathValues(ctx, path).filter((v) => v !== undefined && v !== null && v !== "")
  return values.length ? values : undefined
}

/** `path + 1`: the number after one, such as the next step's index. The spaces tell it from a path. */
const PLUS = /^(.+?)\s+\+\s+(\d+)$/

/** Evaluates `path`, `path + 1` or `path ?? fallback ?? 'literal'`. */
function evaluate(expr: string, ctx: unknown, missing: string[]): unknown {
  const alternatives = expr.split("??")
  for (const alt of alternatives) {
    // An explicit literal always wins, even when empty: `{{ x ?? '' }}` means "optional".
    const lit = literal(alt)
    if (lit.ok) return lit.value
    const plus = alt.trim().match(PLUS)
    if (plus) {
      const n = read(ctx, plus[1])
      if (typeof n === "number") return n + Number(plus[2])
      continue
    }
    const v = read(ctx, alt.trim())
    if (v !== undefined && v !== null && v !== "") return v
  }
  missing.push(expr.trim())
  return undefined
}

export function hasTemplate(s: string): boolean {
  return s.includes("{{")
}

/**
 * Renders `{{ expr }}` placeholders. A string that is a single placeholder
 * keeps the value's type (number, object, …); otherwise values are
 * interpolated as text, through `escape` when given (for the language the
 * template is written in, such as a PromQL string literal).
 */
export function renderString(tpl: string, ctx: unknown, missing: string[] = [], escape?: (s: string) => string): unknown {
  const whole = escape ? null : tpl.match(WHOLE)
  if (whole) return evaluate(whole[1], ctx, missing)
  return tpl.replace(ANY, (_, expr: string) => {
    const v = evaluate(expr, ctx, missing)
    const text = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)
    return escape ? escape(text) : text
  })
}

/**
 * Renders a link's template. A portal path (`/explore/{{metadata.name}}`)
 * gets each value as one URL segment, encoded: a name may hold a `/` (an `oc
 * login` context's, `default/api-ocp:6443/alice`). Any other link
 * (`https://{{$value}}`) takes its values as written.
 */
export function renderLink(tpl: string, ctx: unknown): string {
  if (!tpl.startsWith("/")) return String(renderString(tpl, ctx) ?? "")
  return String(renderString(tpl, ctx, [], encodeURIComponent))
}

const SPREAD = /^\s*\{\{\s*\.\.\.\s*([^}]+?)\s*\}\}\s*$/

/**
 * Renders every string in a value. Keys whose rendered value is `undefined`
 * are dropped. A list item `{{...path}}` spreads the list at `path` into it
 * (nothing when absent), e.g. to append to a list in a merge patch, which
 * replaces lists whole: `["{{...spec.managed.roles}}", { name: … }]`. An
 * object's `"..."` key spreads the object at its path into it, the keys
 * beside it winning: `{ "...": "{{spec.instances[0]}}", replicas: 3 }`, to
 * change one field of a list's item; `$without` beside it lists the keys it
 * leaves out: `{ "...": "{{spec}}", $without: [shutdown] }`. A list item with `$each`, a list,
 * stands for one of each of its entries, read as `item`:
 * `{ $each: "{{values.params}}", name: "{{item.name}}" }`; those whose `$when`
 * is off are left out. An object with `$each` and `$key` is one key for each
 * instead: `{ $each: "{{status.nodes[*]}}", $key: "{{item.id}}", phase: Succeeded }`,
 * to change some of a map's entries. A `$when` may be conditions, as a `where` is, on what
 * the templates read: `[{ path: item.kind, op: eq, value: Secret }]`.
 */
export function renderDeep<T>(value: T, ctx: unknown, missing: string[] = []): T {
  if (typeof value === "string") return renderString(value, ctx, missing) as T
  if (Array.isArray(value)) {
    return value.flatMap((v) => {
      if (v && typeof v === "object" && "$each" in v) {
        return renderEach(v as Record<string, unknown>, ctx, missing)
      }
      const spread = typeof v === "string" ? v.match(SPREAD) : null
      if (!spread) return [renderDeep(v, ctx, missing)]
      const list = evaluate(spread[1], ctx, [])
      return Array.isArray(list) ? structuredClone(list) : []
    }) as T
  }
  if (value && typeof value === "object" && "$each" in value && "$key" in value) {
    return Object.fromEntries(renderEach(value as Record<string, unknown>, ctx, missing).map(({ $key, ...entry }) => [String($key), entry])) as T
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    const spread = (value as Record<string, unknown>)["..."]
    if (spread !== undefined) {
      const base = renderDeep(spread, ctx, missing)
      if (base && typeof base === "object" && !Array.isArray(base)) Object.assign(out, structuredClone(base))
      for (const k of ((value as Record<string, unknown>).$without as string[] | undefined) ?? []) delete out[k]
    }
    for (const [k, v] of Object.entries(value)) {
      if (k === "..." || (k === "$without" && spread !== undefined)) continue
      if (k === "$when" && Array.isArray(v)) {
        out[k] = matchesWhere(ctx, v as Where[])
        continue
      }
      const r = renderDeep(v, ctx, missing)
      if (r !== undefined) out[k] = r
    }
    return out as T
  }
  return value
}

/** One of the template for each entry of its `$each`, without those whose `$when` is off. */
function renderEach({ $each, ...each }: Record<string, unknown>, ctx: unknown, missing: string[]): Record<string, unknown>[] {
  const list = renderDeep($each, ctx, [])
  const items = (Array.isArray(list) ? list : []).map((item) => renderDeep(each, { ...(ctx as object), item }, missing))
  return items.flatMap(({ $when = true, ...item }) => ($when === false || $when === "false" || $when === "" ? [] : [item]))
}

/** Like `renderDeep`, but reports which placeholders could not be resolved. */
export function renderStrict<T>(value: T, ctx: unknown): { value: T; missing: string[] } {
  const missing: string[] = []
  return { value: renderDeep(value, ctx, missing), missing }
}
