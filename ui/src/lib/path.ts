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
 * what a Secret holds, never the secrets). `$cluster` is a real property on
 * API results.
 */
export function getPath(obj: unknown, path: string | undefined): unknown {
  if (!path) return obj
  const tokens = tokenize(path)
  let cur: unknown = obj
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (cur == null) return undefined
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
  return cur
}
