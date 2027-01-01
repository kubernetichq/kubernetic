// What a select whose options are listed from a cluster (`optionsFrom`) asks
// for and offers: read by the control, and by an action that takes something
// off the object picked (`{{picked.<input>…}}`).

import type { OptionsFrom, Query } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { selectorToString } from "./k8s"
import { compareBy } from "./order"
import { getPath } from "./path"
import { hasTemplate, renderStrict, renderString } from "./template"
import { matchesWhere } from "./where"

/** The query with its templates read off `ctx`: `values`, what the form holds, and `object`, the one an action runs on. */
export function optionsQuery(from: OptionsFrom, ctx: { values?: Record<string, unknown>; object?: unknown }): { query: Query; path?: string; missing: string[] } {
  const { value: { query, path }, missing } = renderStrict({ query: from.query, path: from.path }, ctx)
  const selector: unknown = query.labelSelector
  return { query: selector && typeof selector === "object" ? { ...query, labelSelector: selectorToString(selector as Record<string, string>) } : query, path, missing }
}

export interface ObjectOption {
  value: string
  label: string
  obj: ClusterObject
}

/**
 * An option per object listed, in the order `from` says, else by label; or,
 * with `path` (`from`'s, rendered), per entry of the list there, as it is ordered.
 */
export function objectOptions(from: OptionsFrom, items: ClusterObject[], query: Query, path?: string): ObjectOption[] {
  const options = items
    .filter((o) => matchesWhere(o, query.where))
    .flatMap<{ obj: ClusterObject; read: unknown }>((obj) => {
      if (!path) return [{ obj, read: obj }]
      const entries = getPath(obj, path)
      return Array.isArray(entries) ? entries.map((read: unknown) => ({ obj, read })) : []
    })
    .map(({ obj, read }) => ({ obj, value: String(getPath(read, from.value) ?? ""), label: String((from.label && hasTemplate(from.label) ? renderString(from.label, read) : getPath(read, from.label ?? from.value)) ?? "") }))
    // Several objects may give one value (the namespaces of what is listed): it is one option.
    .filter((o, i, all) => o.value && all.findIndex((x) => x.value === o.value) === i)
  if (path) return options
  const inOrder = compareBy(from.order)
  return options.sort((a, b) => inOrder(a.obj, b.obj) || a.label.localeCompare(b.label))
}
