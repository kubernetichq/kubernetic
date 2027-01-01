import { useCallback } from "react"
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router"
import { useFleetDiscovery, useView } from "@/api/idpHooks"
import { useScope, useScreenScope } from "@/app/scope"
import { EXPLORE_ICON } from "@/components/atoms/DynamicIcon"
import { PageHeader } from "@/components/molecules/PageHeader"
import type { ClusterObject } from "@/api/types"
import { useCreateResource } from "@/components/organisms/CreateResourceButton"
import { ResourceTable } from "@/components/organisms/ResourceTable"
import { useViewStudioItem } from "@/components/organisms/ViewStudioItem"
import { typeKey } from "@/lib/k8s"
import { rememberListRows } from "@/lib/listRows"
import { paths, segmentToGroup } from "@/lib/routing"
import { TableCountProvider, useTableCount } from "@/components/molecules/tableCount"
import { CardEdgeContext, PAGE_EDGE } from "@/components/molecules/cardEdge"

/**
 * Any resource type, in one cluster or across the fleet (`*`), through the
 * scope, as a Page is. A link may name the cluster and namespace as
 * parameters (an object's crumb back to its list): they hold until a pick in
 * the top bar, which goes to the scope and leaves the URL bare.
 */
export function ResourceListPage() {
  const params = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const { scope } = useScope()
  const cluster = search.get("cluster") || scope.cluster
  const group = segmentToGroup(params.group ?? "core")
  const version = params.version ?? "v1"
  const resource = params.resource ?? "pods"
  const typeRef = { cluster, group, version, resource }

  // What ⌘/ was searching for.
  const q = search.get("q") ?? ""

  const discovery = useFleetDiscovery(cluster, group)
  const type = discovery.data?.find((t) => t.group === group && t.resource === resource)
  const namespaced = type?.namespaced ?? true
  const picked = search.get("namespace") ?? scope.namespace
  const namespace = namespaced ? picked : ""
  const view = useView(group, resource)
  useScreenScope({
    uses: { cluster: true, namespace: namespaced },
    pinned: { cluster, namespace: picked },
    // A pick is the scope's, as on a Page: the URL keeps no parameters, and what it arrived with gives way.
    onChange: () => {
      if (search.has("cluster") || search.has("namespace")) navigate(paths.list({ group, version, resource }))
    },
  })

  const kind = type?.kind ?? resource
  const apiVersion = group ? `${group}/${version}` : version
  // What it shows, in order, for ↑/↓ on the object opened from it.
  const key = typeKey({ group, resource })
  const remember = useCallback((rows: ClusterObject[]) => rememberListRows(key, { cluster, namespace }, rows), [key, cluster, namespace])
  // How many there are goes beside the title, in the top bar.
  const { count, report } = useTableCount()
  // Its view in the Studio is the title's "…"; creating is the bar's +.
  const studio = useViewStudioItem(group, resource)
  const create = useCreateResource({ list: typeRef, namespace: namespace || undefined, yaml: true, bar: true })
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        count={count}
        // The type alone: the scope's pickers say the cluster and namespace.
        crumbs={[{ label: kind }]}
        title={
          <>
            {kind} <span className="font-normal text-muted-foreground">{apiVersion}</span>
          </>
        }
        favorite={kind}
        description={
          // A line each: a long key (a CRD's group) would leave the rest dangling under it.
          <>
            <span className="block font-mono">{typeKey({ group, resource })}</span>
            <span className="block">{view ? `Columns of view “${view.metadata.name}”` : type?.builtin === false ? "CRD printer columns" : "Default columns"}</span>
            {view?.spec.labelSelector && <span className="block">Only <span className="font-mono">{view.spec.labelSelector}</span></span>}
          </>
        }
        icon={EXPLORE_ICON}
        menu={(create.menuItem || studio) && (
          <>
            {create.menuItem}
            {studio}
          </>
        )}
        actions={create.button}
      />
      {create.dialogs}
      <TableCountProvider value={report}>
        {/* The screen is the table: it runs to the sides and the bottom of the page's card. */}
        <CardEdgeContext.Provider value={PAGE_EDGE}>
          <ResourceTable key={`${cluster}/${typeKey({ group, resource })}/${namespace}/${q}`} initialSearch={q} query={{ ...typeRef, namespace: namespace || undefined, ...(view?.spec.labelSelector ? { labelSelector: view.spec.labelSelector } : {}) }} actions="all" pageSize={20} fill details onRowsChange={remember} />
        </CardEdgeContext.Provider>
      </TableCountProvider>
    </div>
  )
}

/** A list's former path, `/r/<cluster>/<group>/<version>/<resource>`: the same list, its cluster a parameter. */
export function ResourceListRedirect() {
  const params = useParams()
  const [search] = useSearchParams()
  const to = paths.list(
    { cluster: params.cluster ?? "*", group: segmentToGroup(params.group ?? "core"), version: params.version ?? "v1", resource: params.resource ?? "pods" },
    search.get("namespace") || undefined,
  )
  return <Navigate to={to} replace />
}
