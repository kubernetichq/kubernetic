import type { ResourceType } from "@/api/types"
import type { K8sObject } from "@/api/types"
import { parseApiVersion } from "./k8s"

// Every type of an API group, as one: a `resource` of `*` in a View's target
// or a widget's query. For groups whose types aren't known beforehand, each
// made by an object (a Gatekeeper ConstraintTemplate's constraint kind). It
// is no type the API server serves: a list of it is a list per type
// (`useWidgetList`), and what opens or changes one of its objects needs that
// object's own type (`typeOfRow`).

export const ANY_RESOURCE = "*"

export const isAnyResource = (t: { resource: string }) => t.resource === ANY_RESOURCE

/** Whether a target (a View's, a Form's) is of this type: of it by name, or of its whole group. */
export const targets = (target: { group: string; resource: string } | undefined, group: string, resource: string) =>
  !!target && target.group === group && (target.resource === resource || isAnyResource(target))

/** What targets a type: by its name before by its whole group. */
export function findTargeting<T>(all: T[], targetOf: (x: T) => { group: string; resource: string } | undefined, group: string, resource: string): T | undefined {
  const of = all.filter((x) => targets(targetOf(x), group, resource))
  return of.find((x) => targetOf(x)!.resource === resource) ?? of[0]
}

type RowType = { group: string; version: string; resource: string }

/** The types a list is of: one, or each of the group's for `*`, once whatever the versions its clusters prefer. */
export function typesOf(query: { group: string; resource: string }, types: ResourceType[] | undefined): ResourceType[] {
  return oncePerType((types ?? []).filter((t) => t.group === query.group && (isAnyResource(query) || t.resource === query.resource)))
}

/** Each type once, whatever the versions the clusters prefer: in the first's, which the others answer in their own. */
export function oncePerType(types: ResourceType[]): ResourceType[] {
  const byType = new Map<string, ResourceType>()
  for (const t of types) if (!byType.has(`${t.group}/${t.resource}`)) byType.set(`${t.group}/${t.resource}`, t)
  return [...byType.values()]
}

/** The type of one of a list's objects: the list's, or for `*` the object's own, by its kind. */
export function typeOfRow(query: RowType, types: ResourceType[] | undefined, obj: K8sObject): RowType {
  if (!isAnyResource(query)) return { group: query.group, version: query.version, resource: query.resource }
  const { group, version } = parseApiVersion(obj.apiVersion)
  const t = types?.find((x) => x.group === group && x.kind === obj.kind)
  return { group, version, resource: t?.resource ?? query.resource }
}
