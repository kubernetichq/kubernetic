import type { K8sObject } from "@/api/types"
import { displayStatus } from "./k8s"

type Token = { kind: "key"; key: string } | { kind: "index"; index: number } | { kind: "filter"; key: string; value: string }

const TOKEN = /\["([^"]+)"\]|\[(\d+)\]|\[([^=\]]+)=([^\]]*)\]|([^.[\]]+)/g
const cache = new Map<string, Token[]>()

function tokenize(path: string): Token[] {
  let tokens = cache.get(path)
  if (tokens) return tokens
  tokens = []
  for (const m of path.matchAll(TOKEN)) {
    if (m[1] !== undefined) tokens.push({ kind: "key", key: m[1] })
    else if (m[2] !== undefined) tokens.push({ kind: "index", index: Number(m[2]) })
    else if (m[3] !== undefined) tokens.push({ kind: "filter", key: m[3], value: m[4] })
    else tokens.push({ kind: "key", key: m[5] })
  }
  cache.set(path, tokens)
  return tokens
}

/**
 * Reads a value by path. Supports `a.b`, `a[0]`, `a["dotted.key"]`,
 * `conditions[type=Ready].status`, the virtual `$status` (kubectl-style
 * status word) and `$keys`, a map's keys without its values (`data.$keys`:
 * what a ConfigMap holds, never its values). `$cluster` is a real property on
 * API results.
 *
 * A Secret's values are never read: its `data` and `stringData` read as
 * nothing, and a Secret read whole comes without them. Every column,
 * template, `where` and widget reads through here, so none can show or send
 * them on, whatever a Page, View or Form says (and lists and objects bring
 * Secrets by their metadata alone anyway: `metadataOnly`). Only a Form's
 * edit, reading back what it wrote, passes `secretData`.
 */
export function getPath(obj: unknown, path: string | undefined, { secretData = false }: { secretData?: boolean } = {}): unknown {
  if (!path) return secretData ? obj : withoutSecretData(obj)
  const tokens = tokenize(path)
  let cur: unknown = obj
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (cur == null) return undefined
    if (!secretData && t.kind === "key" && SECRET_DATA.has(t.key) && isSecret(cur)) return undefined
    if (t.kind === "key" && t.key === "$status") {
      cur = displayStatus(cur as K8sObject)
      continue
    }
    if (t.kind === "key" && t.key === "$keys") {
      cur = typeof cur === "object" && !Array.isArray(cur) ? Object.keys(cur as object) : undefined
      continue
    }
    if (t.kind === "key") cur = (cur as Record<string, unknown>)[t.key]
    else if (t.kind === "index") cur = (cur as unknown[])[t.index]
    else cur = Array.isArray(cur) ? cur.find((x) => String(x?.[t.key]) === t.value) : undefined
  }
  return secretData ? cur : withoutSecretData(cur)
}

/** A path's keys, for one that goes through maps alone (`metadata.labels["a.b/c"]`); undefined for any other. */
export function pathKeys(path: string): string[] | undefined {
  const tokens = tokenize(path)
  return tokens.length && tokens.every((t) => t.kind === "key") ? tokens.map((t) => (t as { key: string }).key) : undefined
}

/** The fields of a Secret that hold its values. */
const SECRET_DATA = new Set(["data", "stringData"])

export function isSecret(v: unknown): boolean {
  const o = v as Partial<K8sObject> | null
  return typeof o === "object" && o !== null && o.kind === "Secret" && o.apiVersion === "v1"
}

/** `v`, but a Secret without its values. */
function withoutSecretData(v: unknown): unknown {
  if (!isSecret(v)) return v
  const { data: _d, stringData: _s, ...rest } = v as K8sObject & { data?: unknown; stringData?: unknown }
  void _d
  void _s
  return rest
}
