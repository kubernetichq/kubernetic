import { HUB_CLUSTER, IDP_GROUP } from "@/api/idp"
import type { K8sObject, ObjectRef, TypeRef } from "@/api/types"

const e = encodeURIComponent

/** The core API group has no name; it is spelled `core` in URLs. */
export const groupToSegment = (group: string) => group || "core"
export const segmentToGroup = (segment: string) => (segment === "core" ? "" : segment)

/** Cluster-scoped objects have no namespace; it is spelled `_` in URLs. */
export const CLUSTER_SCOPED = "_"

/** `paths.newPage`'s navigation state: where in the sidebar to add the Page once created (its "Add page" menu asked). */
export interface NewPageState {
  addTo?: { section: string; before?: string }
}

export const paths = {
  home: () => "/",
  page: (name: string) => `/p/${e(name)}`,
  /** One table of a Page, full screen. */
  pageTable: (page: string, widget: string) => `/p/${e(page)}/${e(widget)}`,
  /** A chart's table full screen, filtered by one of its groups. */
  pageTableGroup: (page: string, widget: string, group: string) => `/p/${e(page)}/${e(widget)}?group=${e(group)}`,
  /** An object drilled into from a Page's table, under that Page; with its kind, where the table is of every type of a group. */
  drill: (page: string, widget: string, r: { cluster: string; namespace?: string; name: string; kind?: string }) =>
    `/p/${e(page)}/${e(widget)}/${e(r.name)}?cluster=${e(r.cluster)}${r.namespace ? `&namespace=${e(r.namespace)}` : ""}${r.kind ? `&kind=${e(r.kind)}` : ""}`,
  /** A type's list. Its cluster (`*`: all) and namespace are parameters; without them, the scope's apply, which `""` (every namespace) doesn't. `search` is what its search box starts with. */
  list: (t: Omit<TypeRef, "cluster"> & { cluster?: string }, namespace?: string, search?: string) => {
    const q = [t.cluster && `cluster=${e(t.cluster)}`, namespace !== undefined && `namespace=${e(namespace)}`, search && `q=${e(search)}`].filter(Boolean).join("&")
    return `/r/${e(groupToSegment(t.group))}/${e(t.version)}/${e(t.resource)}${q ? `?${q}` : ""}`
  },
  /** An object's own page. A `Cluster` on the hub has its explorer as its page. */
  object: (r: ObjectRef): string =>
    isClusterObject(r)
      ? paths.explore(r.name)
      : `/r/${e(r.cluster)}/${e(groupToSegment(r.group))}/${e(r.version)}/${e(r.resource)}/${e(r.namespace || CLUSTER_SCOPED)}/${e(r.name)}`,
  objectOf: (t: TypeRef, obj: K8sObject & { $cluster?: string }) =>
    paths.object({ ...t, cluster: obj.$cluster ?? t.cluster, namespace: obj.metadata.namespace, name: obj.metadata.name }),
  create: (form: string) => `/create/${e(form)}`,
  explore: (cluster: string) => `/explore/${e(cluster)}`,
  /** Every type of one API group in a cluster, a table each. */
  exploreGroup: (cluster: string, group: string, namespace?: string) =>
    `/explore/${e(cluster)}/${e(groupToSegment(group))}${namespace ? `?namespace=${e(namespace)}` : ""}`,
  studio: (page: string) => `/studio/${e(page)}`,
  /** A new Page in the Studio, unsaved until it is, `title` its title. Under `new/`, so it takes no Page's or View's name. */
  newPage: (title?: string) => `/studio/new/page${title ? `?title=${e(title)}` : ""}`,
  /** A Form in the Studio. */
  studioForm: (form: string) => `/studio/forms/${e(form)}`,
  /** A new Form in the Studio. */
  newForm: () => "/studio/new/form",
  /** A new View in the Studio, of the type `target` when it is known. */
  newView: (target?: { group: string; resource: string }) => `/studio/new/view${target ? `?group=${e(target.group)}&resource=${e(target.resource)}` : ""}`,
  /** A View in the Studio. */
  studioView: (view: string) => `/studio/views/${e(view)}`,
  /** Onboarding, while the hub has no `Cluster`: register the hub. */
  welcome: () => "/welcome",
  /** Register another cluster the IDP reaches by name. */
  newCluster: () => "/clusters/new",
}

/** Whether ref is an IDP `Cluster`, whose page is `paths.explore`. */
export function isClusterObject(r: ObjectRef): boolean {
  return r.cluster === HUB_CLUSTER && r.group === IDP_GROUP && r.resource === "clusters"
}
