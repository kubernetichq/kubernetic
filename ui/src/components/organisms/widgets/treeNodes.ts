import type { Column, TreeWidget as TreeWidgetSpec } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import type { GraphBadge, GraphNode } from "@/components/molecules/ResourceGraph"
import { displayStatus, formatDuration, parseApiVersion } from "@/lib/k8s"
import { intentOf } from "@/lib/status"
import { columnText } from "../CellValue"

/** An entry in an object's list of the resources it manages, once parsed. */
export interface ResourceEntry {
  group?: string
  version?: string
  kind: string
  namespace?: string
  name: string
  [key: string]: unknown
}

/** Reads a list of managed resources in either format (see `TreeWidget.entries`), or the one a reference names (a Machine's `spec.infrastructureRef`). */
export function parseEntries(at: unknown, format: TreeWidgetSpec["entries"]): ResourceEntry[] {
  const listed = at && typeof at === "object" && "kind" in at && "name" in at ? [at] : at
  if (!Array.isArray(listed)) return []
  if (format !== "flux") {
    // Object references (`{apiVersion, kind, name}`, as in Crossplane's `resourceRefs`) name the group and version together; Cluster API's, the group as `apiGroup`.
    return (listed as (ResourceEntry & { apiVersion?: string; apiGroup?: string })[])
      .filter((e) => e?.kind && e.name)
      .map((e) => (e.group === undefined && typeof e.apiVersion === "string" ? { ...e, ...parseApiVersion(e.apiVersion) } : e.group === undefined && e.apiGroup ? { ...e, group: e.apiGroup } : e))
  }
  // Flux: `<namespace>_<name>_<group>_<Kind>`; none of those may contain `_`, and cluster-scoped objects have no namespace.
  return (listed as { id?: unknown; v?: string }[]).flatMap((e) => {
    const parts = typeof e?.id === "string" ? e.id.split("_") : []
    if (parts.length !== 4 || !parts[1] || !parts[3]) return []
    const [namespace, name, group, kind] = parts
    return [{ ...e, namespace: namespace || undefined, name, group, kind, version: e.v }]
  })
}

/** A live object's status word. A ReplicaSet left scaled down by a rollout is history, not a problem. */
export function liveBadge(o: ClusterObject): GraphBadge[] {
  const status = displayStatus(o)
  return status ? [{ label: "Status", value: status, intent: intentOf(status, o.kind === "ReplicaSet" ? { ScaledDown: "neutral" } : undefined) }] : []
}

/** Fields of an entry or a step, as badges: those with nothing left out. */
export function badgesOf(columns: Column[] | undefined, obj: unknown): GraphBadge[] {
  return (columns ?? []).flatMap((c) => {
    const text = columnText(c, obj)
    if (!text) return []
    const value = c.format === "duration" ? formatDuration(Number(text) * 1000) : text
    return [{ label: c.header, value, intent: c.format === "status" ? intentOf(value, c.intents) : undefined }]
  })
}

export const byKindThenName = (a: GraphNode, b: GraphNode) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
