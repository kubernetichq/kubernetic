// Hooks for the IDP's own custom resources. They are plain Kubernetes lists
// on the hub cluster — the same hooks any other resource uses.

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { createContext, useContext, useEffect, useMemo } from "react"
import { can, canSeePage, glob } from "@/lib/access"
import { findTargeting, isAnyResource, typesOf } from "@/lib/anyType"
import { createsKind, formOf, isPrimaryOf, valuesFromObjects } from "@/lib/formValues"
import { matchesWhere } from "@/lib/where"
import { parseApiVersion, typeOfObject } from "@/lib/k8s"
import { uncovered } from "@/lib/coverage"
import { ownedOnly } from "@/lib/owned"
import { formRequires, onlyServing, parseTypeName, servedTypes, typeName, unmetRequirements, type ServedTypes } from "@/lib/requires"
import { paths } from "@/lib/routing"
import { renderDeep } from "@/lib/template"
import { api } from "./client"
import { discoveryOptions, mergeLists, resultsKey, useAccess, useResource, useResourceList, useResourceLists, useWhoami } from "./hooks"
import { DEFAULT_CLUSTER, HUB_CLUSTER, IDP_GROUP, IDP_VERSION, typesCluster, type Cluster, type Coverage, type Owned, type Page, type Profile, type Form, type View, type Theme, type TypeRequirement } from "./idp"
import { DISCOVERY_STALE_MS, queryKeys } from "./queryKeys"
import { wholeRef, type ClusterObject, type K8sObject, type ListQuery, type ListResult, type ObjectRef, type ResourceType } from "./types"

const idp = (resource: string) => ({ cluster: HUB_CLUSTER, group: IDP_GROUP, version: IDP_VERSION, resource })

// Getters: the hub is named by the backend after this module loads.
export const IDP_TYPES = {
  get clusters() { return idp("clusters") },
  get pages() { return idp("pages") },
  get views() { return idp("views") },
  get forms() { return idp("forms") },
  get accessPolicies() { return idp("accesspolicies") },
  get themes() { return idp("themes") },
  get profiles() { return idp("profiles") },
}

export function useClusters() {
  const q = useResourceList(IDP_TYPES.clusters)
  return { ...q, clusters: (q.data?.items ?? []) as ClusterObject<Cluster>[] }
}

/** A widget's list, which may ask only for what nothing covers (`Query.uncoveredBy`), of the clusters that serve another type (`Query.servedWith`), or for what one object owns (`Query.ownedBy`). */
export type WidgetQuery = ListQuery & { uncoveredBy?: Coverage; servedWith?: TypeRequirement; ownedBy?: Owned }

/**
 * `useResourceList`, or for a query of every type of a group (`resource: "*"`,
 * see `lib/anyType.ts`) a list and watch per type its clusters serve, as one:
 * their objects by type, then as listed. A type a cluster doesn't serve is
 * skipped there, as in any fan-out. Made by objects, types come and go: once
 * the Clusters' statuses say so, their discovery is asked again.
 */
export function useAnyResourceList(asked: ListQuery | null) {
  const qc = useQueryClient()
  const any = !!asked && isAnyResource(asked)
  const one = useResourceList(any ? null : asked)
  const types = useFleetDiscovery(asked?.cluster ?? DEFAULT_CLUSTER, asked?.group)
  const lists = useMemo(
    () => (any ? typesOf(asked, types.data).sort((a, b) => a.kind.localeCompare(b.kind)).map((t) => ({ ...asked, version: t.version, resource: t.resource })) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [any, JSON.stringify(asked), types.data],
  )
  const each = useResourceLists(lists)

  const { clusters } = useClusters()
  const reported = any
    ? clusters
        .filter((c) => glob(asked.cluster, c.metadata.name))
        .map((c) => [c.metadata.name, ...(c.status?.resourceTypes ?? []).filter((n) => parseTypeName(n)?.group === asked.group).sort()].join(" "))
        .join("\n")
    : ""
  useEffect(() => {
    for (const line of reported ? reported.split("\n") : []) {
      const [cluster, ...names] = line.split(" ")
      const known = qc.getQueryData<ResourceType[]>(queryKeys.discovery(cluster))
      const has = known && new Set(known.map(typeName))
      if (has && names.some((n) => !has.has(n))) void qc.invalidateQueries({ queryKey: queryKeys.discovery(cluster) })
    }
  }, [reported, qc])

  const key = resultsKey(each)
  const merged = useMemo(() => (lists.length ? mergeLists(lists, each, (q) => q.resource) : undefined), [lists, key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!any) return one
  if (merged) return merged
  // No type to list: none is served yet (an empty list), or not known.
  const settled = !!types.data
  return {
    ...one,
    data: settled ? NOTHING : undefined,
    error: settled ? null : types.error,
    status: settled ? "success" : types.error ? "error" : "pending",
    isPending: !settled && !types.error,
    isLoading: !settled && !types.error,
    isError: !settled && !!types.error,
    isSuccess: settled,
  } as typeof one
}

const NOTHING: ListResult = { items: [], columns: [], errors: [], resourceVersions: {} }

/**
 * `useAnyResourceList` for a widget's query: with `uncoveredBy`, what no object
 * of the other list covers. That list is asked of the same clusters, and
 * what one of them failed to answer is left out and among the errors: it
 * can't be told uncovered. With `servedWith`, what the clusters that don't
 * serve that type hold is left out, as their Clusters' statuses say. With
 * `ownedBy`, what the object doesn't own is, the type between them listed too.
 */
export function useWidgetList(asked: WidgetQuery | null) {
  const { uncoveredBy, servedWith, ownedBy, ...query } = asked ?? ({} as WidgetQuery)
  const whole = useAnyResourceList(asked ? query : null)
  const { clusters } = useClusters()
  const served = JSON.stringify(servedWith)
  const serving = useMemo(() => (served && whole.data ? onlyServing(whole.data, clusters, JSON.parse(served) as TypeRequirement) : undefined), [served, whole.data, clusters])
  const among = servedWith ? ({ ...whole, data: serving } as typeof whole) : whole
  const list = useOwned(among, query, asked ? ownedBy : undefined)
  const covering = useResourceList(asked && uncoveredBy ? { cluster: query.cluster, group: uncoveredBy.group, version: uncoveredBy.version, resource: uncoveredBy.resource, namespace: uncoveredBy.namespace } : null)
  const by = JSON.stringify(uncoveredBy)
  const data = useMemo(() => {
    if (!by || !list.data || !covering.data) return undefined
    return uncovered(list.data, covering.data, JSON.parse(by) as Coverage)
  }, [by, list.data, covering.data])
  if (!uncoveredBy) return list
  // The other list is as much of the answer: until it is here there is none, and its failure is this one's.
  return { ...(covering.isError && !list.isError ? covering : list), isPending: list.isPending || covering.isPending, isSuccess: list.isSuccess && covering.isSuccess, data } as typeof list
}

/** What of `list` an object owns (`Query.ownedBy`), once what may be between them is listed too. */
function useOwned(list: ReturnType<typeof useAnyResourceList>, query: ListQuery, ownedBy: Owned | undefined): typeof list {
  const through = ownedBy?.through
  const between = useResourceList(through ? { cluster: query.cluster, namespace: query.namespace, group: through.group, version: through.version, resource: through.resource, metadataOnly: true } : null)
  const by = JSON.stringify(ownedBy)
  const waiting = !!through && !between.data
  const data = useMemo(() => (by && list.data && !waiting ? ownedOnly(list.data, between.data, JSON.parse(by) as Owned) : undefined), [by, list.data, between.data, waiting])
  if (!ownedBy) return list
  if (!through) return { ...list, data } as typeof list
  // As with what covers a list: no answer until both are here, and either's failure is this one's.
  return { ...(between.isError && !list.isError ? between : list), isPending: list.isPending || between.isPending, isSuccess: list.isSuccess && between.isSuccess, data } as typeof list
}

/**
 * The types a list of `cluster` may hold: its own, or for a pattern (`*`,
 * `prod-*`) those of every cluster it matches, each listed once, so a type
 * only some serve (OpenShift's Routes) is known. A cluster that doesn't
 * answer adds none. The portal's own (`group`), and any while no `Cluster`
 * matches (they can't be read, or none does), come from `typesCluster`.
 * Not `enabled`, it asks no cluster, and has what is cached.
 */
export function useFleetDiscovery(cluster: string, group?: string, { enabled = true }: { enabled?: boolean } = {}): { data: ResourceType[] | undefined; error: Error | null } {
  const { clusters } = useClusters()
  const fanOut = cluster.includes("*")
  const matched = fanOut ? clusters.map((c) => c.metadata.name).filter((name) => glob(cluster, name)) : [cluster]
  // The portal's own types are the hub's alone, which run locally is no `Cluster`.
  const names = (fanOut && group === IDP_GROUP) || matched.length === 0 ? [typesCluster(group)] : matched
  const results = useQueries({
    queries: names.map((name) => ({ ...discoveryOptions(name), enabled })),
  })
  // By what each cluster last answered, not by the array of them, which is new every render.
  const answered = results.map((r, i) => `${names[i]}@${r.dataUpdatedAt}`).join()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => {
    if (results.every((r) => !r.data)) return undefined
    const byKey = new Map<string, ResourceType>()
    for (const t of results.flatMap((r) => r.data ?? [])) {
      const key = `${t.group}/${t.version}/${t.resource}`
      if (!byKey.has(key)) byKey.set(key, t)
    }
    return [...byKey.values()]
  }, [answered])
  // Why there is none: every cluster asked failed.
  return { data, error: !data && results.every((r) => r.isError) ? (results[0]?.error ?? null) : null }
}

export function usePages() {
  const q = useResourceList(IDP_TYPES.pages)
  return { ...q, pages: (q.data?.items ?? []) as ClusterObject<Page>[] }
}

/**
 * The types the fleet serves, as the `Cluster`s' statuses record them: one
 * watched list of the hub, which the sidebar lists anyway.
 */
export function useServedTypes(): ServedTypes {
  const { clusters, isPending, isError } = useClusters()
  return useMemo(() => servedTypes(clusters, !isPending || isError), [clusters, isPending, isError])
}

/**
 * Pages the current user's AccessPolicies make visible, by title, leaving
 * out those whose `requires` no cluster serves. Pending until the Clusters
 * say what is served, so a Page never shows and then goes.
 */
export function useVisiblePages() {
  const access = useAccess()
  const q = usePages()
  const served = useServedTypes()
  const pages = useMemo(
    () =>
      q.pages
        .filter((p) => canSeePage(access, p.metadata.name) && !unmetRequirements(p.spec.requires, served).length)
        .sort((a, b) => a.spec.title.localeCompare(b.spec.title)),
    [q.pages, access, served],
  )
  return { ...q, isPending: q.isPending || !served.settled, pages, loadingAccess: !access }
}

export function usePage(name: string | undefined) {
  return useResource(name ? { ...IDP_TYPES.pages, name } : null) as ReturnType<typeof useResource> & { data?: ClusterObject<Page> }
}

/**
 * A View being edited in the Studio, unsaved: under it, every screen
 * reads it in place of the saved one of its name, and of its target's, so the
 * Studio previews with the real list and object screens.
 */
export const DraftViewContext = createContext<ClusterObject<View> | undefined>(undefined)

export function useViews() {
  const q = useResourceList(IDP_TYPES.views)
  const draft = useContext(DraftViewContext)
  const views = useMemo(() => {
    const saved = (q.data?.items ?? []) as ClusterObject<View>[]
    if (!draft) return saved
    const { group, resource } = draft.spec.target
    return [draft, ...saved.filter((v) => v.metadata.name !== draft.metadata.name && !(v.spec.target.group === group && v.spec.target.resource === resource))]
  }, [q.data, draft])
  return { ...q, views }
}

/** The View of a type: its own, else its group's (`resource: "*"`). */
export function useView(group: string, resource: string): View | undefined {
  const { views } = useViews()
  return findTargeting(views, (v) => v.spec.target, group, resource)
}

export function useForms() {
  const q = useResourceList(IDP_TYPES.forms)
  return { ...q, forms: (q.data?.items ?? []) as ClusterObject<Form>[] }
}

/** The Forms of a type some cluster serves: those worth offering. Pending until the Clusters say what is served, as `useVisiblePages` is. */
export function useAvailableForms() {
  const q = useForms()
  const served = useServedTypes()
  const forms = useMemo(() => ((q.data?.items ?? []) as ClusterObject<Form>[]).filter((f) => !unmetRequirements(formRequires(f), served).length), [q.data, served])
  return { ...q, isPending: q.isPending || !served.settled, forms }
}

export function useForm(name: string | undefined) {
  return useResource(name ? { ...IDP_TYPES.forms, name } : null) as ReturnType<typeof useResource> & { data?: ClusterObject<Form> }
}

/** The form offered as "Create" for a resource type, if any. */
export function useFormForType(group: string, resource: string): Form | undefined {
  const { forms } = useForms()
  return findTargeting(forms, (f) => f.spec.target, group, resource)
}

/**
 * The form that edits `obj`: the one that created it, if `obj` is that
 * form's primary object (none for its other objects), else the form creating its type (whose first
 * manifest is of its kind). Editing only patches what the user changes, so a
 * Deployment made by hand or by a pipeline keeps everything the form doesn't
 * touch.
 */
export function useFormOf(obj: ClusterObject | undefined): Form | undefined {
  const { forms } = useForms()
  if (!obj) return undefined
  const name = formOf(obj)
  const edits = (f: Form) => matchesWhere(obj, f.spec.edits)
  const creator = name ? forms.find((f) => f.metadata.name === name && edits(f)) : undefined
  // What a form created alongside its primary object (a Deployment's Service) is edited through that.
  if (creator) return isPrimaryOf(creator, obj) ? creator : undefined
  const { group } = parseApiVersion(obj.apiVersion)
  return forms.find((f) => {
    const tpl = f.spec.resources[0]
    return tpl && createsKind(f, obj.kind) && parseApiVersion(tpl.apiVersion).group === group && edits(f)
  })
}

/**
 * The field values for editing `obj` with the form that created it. Read
 * from `obj` and from the other objects the form created alongside it (a
 * Deployment's Service, a Namespace's ResourceQuota), fetched by the names
 * `obj` implies. `live[i]` is what manifest `i` created, if it still exists.
 */
export function useFormEditValues(form: ClusterObject<Form> | Form | undefined, obj: ClusterObject | undefined, ref: ObjectRef | undefined) {
  const user = useWhoami().data?.user
  const qc = useQueryClient()
  const key = form && ref ? queryKeys.formEdit(form.metadata.name, ref) : undefined
  // Closed (no `obj`), the snapshot goes, so the next open reads the objects again,
  // however soon after a save: one kept would show them as they were.
  useEffect(() => {
    if (!obj && key) qc.removeQueries({ queryKey: key, exact: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obj, qc, JSON.stringify(key)])
  return useQuery({
    queryKey: key ?? ["form-edit", "disabled"],
    enabled: !!form && !!obj && !!ref && !!user,
    // A snapshot for the draft: taken on every open, never under the user's typing.
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const f = form!
      const cluster = obj!.$cluster
      // Read from the cluster, not the cached object, which a watch may not have caught up with yet.
      // Whole, a Secret too: an edit is one of the two places its values are read (`WHOLE`).
      const primary = await api.get(wholeRef(ref!))
      const live: (K8sObject | undefined)[] = f.spec.resources.map((_, i) => (i === 0 ? primary : undefined))
      const known = valuesFromObjects(f, live, cluster).values
      const others = f.spec.resources.map((_, i) => i).slice(1)
      if (others.length) {
        const types = await qc.fetchQuery({ queryKey: queryKeys.discovery(cluster), queryFn: () => api.discovery(cluster), staleTime: DISCOVERY_STALE_MS })
        await Promise.all(
          others.map(async (i) => {
            const m = renderDeep(f.spec.resources[i], { values: known, user })
            const t = typeOfObject(types, m)
            if (!t || !m.metadata?.name) return
            try {
              const got = await api.get(wholeRef({ cluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? m.metadata.namespace || "default" : undefined, name: m.metadata.name }))
              // Something under that name the form didn't create tells nothing about the form's values.
              if (formOf(got) === f.metadata.name) live[i] = got
            } catch (err) {
              // Missing is an answer (the form didn't create it); anything else is a real failure.
              if ((err as { status?: number }).status !== 404) throw err
            }
          }),
        )
      }
      return { ...valuesFromObjects(f, live, cluster), live }
    },
  })
}

export function useThemes() {
  const q = useResourceList(IDP_TYPES.themes)
  return { ...q, themes: (q.data?.items ?? []) as ClusterObject<Theme>[] }
}

export function useProfiles() {
  const q = useResourceList(IDP_TYPES.profiles)
  return { ...q, profiles: (q.data?.items ?? []) as ClusterObject<Profile>[] }
}

/**
 * Where the current user manages Profiles: the `profiles` Page when they can
 * see it, else the list of the type. Undefined unless their RBAC lets them
 * create, change or delete Profiles.
 */
export function useManageProfilesLink(): string | undefined {
  const access = useAccess()
  const target = { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "profiles", namespaced: false }
  if (!(["create", "update", "patch", "delete"] as const).some((v) => can(access, v, target))) return undefined
  return canSeePage(access, "profiles") ? paths.page("profiles") : paths.list(IDP_TYPES.profiles)
}
