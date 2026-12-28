import type { ClusterObject } from "@/api/types"
import { selectorToString } from "./k8s"
import { refAt } from "./reference"
import { renderString } from "./template"

/** What a cluster is called from inside it: by Argo CD, and by the address its API server has there. */
const OWN_CLUSTER = new Set(["in-cluster", "https://kubernetes.default.svc"])

/** The cluster an object says its resources live in (`TopologySpec.cluster`, `TreeWidget.cluster`): a Cluster's name, else what it names as it is. */
export function clusterAt(obj: ClusterObject, path: string | undefined, clusters: { metadata: { name: string }; spec: { server?: string } }[]): string {
  const bare = (v: unknown) => String(v ?? "").replace(/\/+$/, "")
  const named = bare(refAt(obj, path))
  if (!named || OWN_CLUSTER.has(named)) return obj.$cluster
  return clusters.find((c) => c.spec.server && bare(c.spec.server) === named)?.metadata.name ?? named
}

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
