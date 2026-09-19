import { getPath } from "./path"

const WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/
const ANY = /\{\{\s*([^}]+?)\s*\}\}/g

function literal(s: string): { ok: true; value: unknown } | { ok: false } {
  const t = s.trim()
  if (/^(['"]).*\1$/.test(t)) return { ok: true, value: t.slice(1, -1) }
  if (/^-?\d+(\.\d+)?$/.test(t)) return { ok: true, value: Number(t) }
  if (t === "true" || t === "false") return { ok: true, value: t === "true" }
  return { ok: false }
}

/** Evaluates `path` or `path ?? fallback ?? 'literal'`. */
function evaluate(expr: string, ctx: unknown, missing: string[]): unknown {
  const alternatives = expr.split("??")
  for (const alt of alternatives) {
    // An explicit literal always wins, even when empty: `{{ x ?? '' }}` means "optional".
    const lit = literal(alt)
    if (lit.ok) return lit.value
    const v = getPath(ctx, alt.trim())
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
 * interpolated as text.
 */
export function renderString(tpl: string, ctx: unknown, missing: string[] = []): unknown {
  const whole = tpl.match(WHOLE)
  if (whole) return evaluate(whole[1], ctx, missing)
  return tpl.replace(ANY, (_, expr: string) => {
    const v = evaluate(expr, ctx, missing)
    return v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)
  })
}

/** Renders every string in a value. Keys whose rendered value is `undefined` are dropped. */
export function renderDeep<T>(value: T, ctx: unknown, missing: string[] = []): T {
  if (typeof value === "string") return renderString(value, ctx, missing) as T
  if (Array.isArray(value)) return value.map((v) => renderDeep(v, ctx, missing)) as T
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      const r = renderDeep(v, ctx, missing)
      if (r !== undefined) out[k] = r
    }
    return out as T
  }
  return value
}

/** Like `renderDeep`, but reports which placeholders could not be resolved. */
export function renderStrict<T>(value: T, ctx: unknown): { value: T; missing: string[] } {
  const missing: string[] = []
  return { value: renderDeep(value, ctx, missing), missing }
}
