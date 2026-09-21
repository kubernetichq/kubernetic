// Hooks for the IDP's own custom resources. They are plain Kubernetes lists
// on the hub cluster — the same hooks any other resource uses.

import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"
import { canSeePage } from "@/lib/access"
import { primaryIndex, valuesFromObjects } from "@/lib/formValues"
import { typeOfObject } from "@/lib/k8s"
import { renderDeep } from "@/lib/template"
import { api } from "./client"
import { useAccess, useResource, useResourceList, useWhoami } from "./hooks"
import { HUB_CLUSTER, IDP_GROUP, IDP_VERSION, type Cluster, type Page, type ResourceForm, type ResourceView, type Theme } from "./idp"
import { queryKeys } from "./queryKeys"
import type { ClusterObject, K8sObject, ObjectRef } from "./types"

const idp = (resource: string) => ({ cluster: HUB_CLUSTER, group: IDP_GROUP, version: IDP_VERSION, resource })

export const IDP_TYPES = {
  clusters: idp("clusters"),
  pages: idp("pages"),
  resourceViews: idp("resourceviews"),
  resourceForms: idp("resourceforms"),
  accessPolicies: idp("accesspolicies"),
  themes: idp("themes"),
}

export function useClusters() {
  const q = useResourceList(IDP_TYPES.clusters)
  return { ...q, clusters: (q.data?.items ?? []) as ClusterObject<Cluster>[] }
}

export function usePages() {
  const q = useResourceList(IDP_TYPES.pages)
  return { ...q, pages: (q.data?.items ?? []) as ClusterObject<Page>[] }
}

/** Pages the current user's AccessPolicies make visible, in navigation order. */
export function useVisiblePages() {
  const access = useAccess()
  const q = usePages()
  const pages = useMemo(
    () =>
      q.pages
        .filter((p) => canSeePage(access, p.metadata.name))
        .sort((a, b) => (a.spec.navigation?.order ?? 999) - (b.spec.navigation?.order ?? 999)),
    [q.pages, access],
  )
  return { ...q, pages, loadingAccess: !access }
}

export function usePage(name: string | undefined) {
  return useResource(name ? { ...IDP_TYPES.pages, name } : null) as ReturnType<typeof useResource> & { data?: ClusterObject<Page> }
}

export function useResourceViews() {
  const q = useResourceList(IDP_TYPES.resourceViews, { watch: false })
  return { ...q, views: (q.data?.items ?? []) as ClusterObject<ResourceView>[] }
}

export function useResourceView(group: string, resource: string): ResourceView | undefined {
  const { views } = useResourceViews()
  return views.find((v) => v.spec.target.group === group && v.spec.target.resource === resource)
}

export function useResourceForms() {
  const q = useResourceList(IDP_TYPES.resourceForms, { watch: false })
  return { ...q, forms: (q.data?.items ?? []) as ClusterObject<ResourceForm>[] }
}

export function useResourceForm(name: string | undefined) {
  return useResource(name ? { ...IDP_TYPES.resourceForms, name } : null) as ReturnType<typeof useResource> & { data?: ClusterObject<ResourceForm> }
}

/** The form offered as "Create" for a resource type, if any. */
export function useFormForType(group: string, resource: string): ResourceForm | undefined {
  const { forms } = useResourceForms()
  return forms.find((f) => f.spec.target?.group === group && f.spec.target?.resource === resource)
}

/**
 * The field values for editing `obj` with `form`. Read from `obj` and from
 * the other objects the form renders alongside it (a Deployment's Service, a
 * Namespace's ResourceQuota), which are fetched by the names `obj` implies.
 */
export function useFormEditValues(form: ClusterObject<ResourceForm> | ResourceForm | undefined, obj: ClusterObject | undefined, ref: ObjectRef | undefined) {
  const user = useWhoami().data?.user
  return useQuery({
    queryKey: form && ref ? queryKeys.formEdit(form.metadata.name, ref) : ["form-edit", "disabled"],
    enabled: !!form && !!obj && !!ref && !!user,
    // A snapshot for the draft: refetched on every open, never under the user's typing.
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const f = form!
      const cluster = obj!.$cluster
      const primary = primaryIndex(f, obj!)
      const live: (K8sObject | undefined)[] = f.spec.resources.map((_, i) => (i === primary ? obj : undefined))
      const known = valuesFromObjects(f, live, primary, cluster).values
      const others = f.spec.resources.map((_, i) => i).filter((i) => i !== primary)
      if (others.length) {
        const types = await api.discovery(cluster)
        await Promise.all(
          others.map(async (i) => {
            const m = renderDeep(f.spec.resources[i], { values: known, user })
            const t = typeOfObject(types, m)
            if (!t || !m.metadata?.name) return
            try {
              live[i] = await api.get({ cluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? m.metadata.namespace || "default" : undefined, name: m.metadata.name })
            } catch (err) {
              // Missing is an answer (the form didn't create it); anything else is a real failure.
              if ((err as { status?: number }).status !== 404) throw err
            }
          }),
        )
      }
      return valuesFromObjects(f, live, primary, cluster)
    },
  })
}

export function useThemes() {
  const q = useResourceList(IDP_TYPES.themes, { watch: false })
  return { ...q, themes: (q.data?.items ?? []) as ClusterObject<Theme>[] }
}
