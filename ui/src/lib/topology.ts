import type { ClusterObject } from "@/api/types"
import { selectorToString } from "./k8s"
import { renderString } from "./template"

/** A `topology` template rendered against an object: a selector or a namespace, or nothing where it reads what isn't there. */
export function renderTopology(tpl: string | undefined, obj: ClusterObject): string | undefined {
  if (!tpl) return undefined
  const missing: string[] = []
  const v = renderString(tpl, { object: obj }, missing)
  if (missing.length) return undefined
  // A label map (`spec.selector.matchLabels`) becomes `k=v,…`; an empty one selects nothing here, not everything.
  if (v && typeof v === "object") return selectorToString(v as Record<string, string>) || undefined
  return typeof v === "string" && v.trim() ? v : undefined
}
