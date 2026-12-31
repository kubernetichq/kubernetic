import { IDP_GROUP, type Column, type Where } from "@/api/idp"
import type { ListQuery } from "@/api/types"
import { STATUS_FROM_CELLS } from "./k8s"
import { USAGE_FROM_METADATA } from "./usage"

// A list may come by each object's metadata and its row's cells alone
// (`ListQuery.metadataOnly`): a fraction of the bytes for most types (a
// Deployment's or a Pod's spec and status are most of it), listed and
// watched the same way. Whatever shows a list asks so when nothing it reads
// is beyond those: its columns, conditions, grouping. These say whether it is.

type TypeKey = { group: string; resource: string }

/** What an object read by its metadata and cells still has: its kind, metadata, cluster and cells, and what is listed beside it (`$newest`). */
const SLIM_ROOTS = new Set(["apiVersion", "kind", "metadata", "$cluster", "$cells", "$newest"])

/**
 * Whether `path` reads only what a metadata-only object has. `$status` does
 * for the types whose status their printed cells say (`STATUS_FROM_CELLS`).
 * No path reads nothing.
 */
export function slimPath(path: string | undefined, type: TypeKey): boolean {
  if (!path) return true
  const root = /^[^.[]+/.exec(path.trim())?.[0] ?? ""
  if (root === "$status") return path.trim() === "$status" && STATUS_FROM_CELLS.has(`${type.group}/${type.resource}`)
  return SLIM_ROOTS.has(root)
}

/**
 * Whether a template reads only what a metadata-only object has: each
 * `{{ a ?? b ?? 'literal' }}`'s paths do. `extra` are roots the template's
 * context adds beside the object (a link's `$value`).
 */
export function slimTemplate(tpl: string | undefined, type: TypeKey, extra: string[] = [], { under }: { under?: string } = {}): boolean {
  if (!tpl) return true
  for (const m of tpl.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) {
    for (const alt of m[1].split("??")) {
      const t = alt.trim()
      if (/^(['"]).*\1$/.test(t) || /^-?\d+(\.\d+)?$/.test(t) || t === "true" || t === "false") continue
      if (extra.some((r) => t === r || t.startsWith(`${r}.`) || t.startsWith(`${r}[`))) continue
      // A template rendered against `{ [under]: obj }` (a view's `topology`'s `{ object }`) reads the object under it.
      if (under && !t.startsWith(`${under}.`)) return false
      if (!slimPath(under ? t.slice(under.length + 1) : t, type)) return false
    }
  }
  return true
}

/**
 * Whether a type's own objects say no status beyond what their cells do:
 * Kubernetes' own types (served by the core, in its groups), whose
 * `displayStatus` is either read from cells (`STATUS_FROM_CELLS`) or none.
 * A CRD's, or an aggregated API's (OpenShift's Builds have phases), reads
 * its status.
 */
export function slimStatus(t: TypeKey & { builtin?: boolean }): boolean {
  if (STATUS_FROM_CELLS.has(`${t.group}/${t.resource}`)) return true
  return !!t.builtin && (t.group === "" || !t.group.includes(".") || t.group.endsWith(".k8s.io"))
}

/**
 * Whether a column shows only what a metadata-only object has. A `$usage`
 * column does where its pods are told without the object
 * (`USAGE_FROM_METADATA`: a Pod's and a Node's by name, a workload's or a
 * Service's by the selector its table prints), and those `pods` picks by the
 * row's metadata. What it is a share of (requests, allocatable) is read on
 * hover, of that row alone (`UsageCell`).
 */
export function slimColumn(c: Column, type: TypeKey): boolean {
  if (c.path?.startsWith("$usage")) return c.pods ? slimTemplate(c.pods, type) : USAGE_FROM_METADATA.has(`${type.group}/${type.resource}`)
  if (!slimPath(c.path, type) || !(c.ref ?? "").split("??").every((p) => slimPath(p, type))) return false
  if (!slimTemplate(c.template, type)) return false
  if (c.link && c.link !== "$detail" && !slimTemplate(c.link, type, ["$value"])) return false
  if (![c.of].flat().every((p) => slimPath(p, type))) return false
  if (!(c.cases ?? []).every((x) => slimWhere(x.when, type) && slimTemplate(x.value, type))) return false
  if (c.used && !Object.values(c.used.match).every((p) => slimPath(p, type))) return false
  return true
}

/** Whether conditions read only what a metadata-only object has (their values are rendered elsewhere, against the page). */
export function slimWhere(where: Where[] | undefined, type: TypeKey): boolean {
  return (where ?? []).every((w) => slimPath(w.path, type))
}

/**
 * `q`, metadata-only when `slim`. The portal's own types aren't: they're few,
 * and what is read of them (a built-in's `$builtIn`) is beside the metadata.
 */
export function slimQuery<Q extends ListQuery>(q: Q, slim: boolean): Q {
  return slim && q.group !== IDP_GROUP ? { ...q, metadataOnly: true } : q
}
