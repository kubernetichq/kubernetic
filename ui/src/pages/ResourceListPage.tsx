import { LayoutTemplate } from "lucide-react"
import { useCallback } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { useAccess } from "@/api/hooks"
import { useFleetDiscovery, useView, useViews } from "@/api/idpHooks"
import { DEFAULT_CLUSTER } from "@/api/idp"
import { useScope, useScreenScope } from "@/app/scope"
import { EXPLORE_ICON } from "@/components/atoms/DynamicIcon"
import { PageHeader } from "@/components/molecules/PageHeader"
import type { ClusterObject } from "@/api/types"
import { CreateResourceButton } from "@/components/organisms/CreateResourceButton"
import { ResourceTable } from "@/components/organisms/ResourceTable"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { typeKey } from "@/lib/k8s"
import { rememberListRows } from "@/lib/listRows"
import { paths, segmentToGroup } from "@/lib/routing"

/**
 * Any resource type, in one cluster or across the fleet (`*`). The URL names
 * the cluster, and the namespace when it has one; otherwise the scope's
 * namespace applies. The top bar's pickers move between them.
 */
export function ResourceListPage() {
  const params = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const { scope } = useScope()
  const cluster = params.cluster ?? "*"
  const group = segmentToGroup(params.group ?? "core")
  const version = params.version ?? "v1"
  const resource = params.resource ?? "pods"
  const typeRef = { cluster, group, version, resource }

  const discovery = useFleetDiscovery(cluster, group)
  const type = discovery.data?.find((t) => t.group === group && t.resource === resource)
  const namespaced = type?.namespaced ?? true
  const picked = search.get("namespace") ?? scope.namespace
  const namespace = namespaced ? picked : ""
  const view = useView(group, resource)
  // None until the views are in: only then is "Create view" what it says.
  const viewsLoaded = useViews().isSuccess
  const access = useAccess()
  useScreenScope({
    uses: { cluster: true, namespace: namespaced },
    pinned: { cluster, namespace: picked },
    onChange: (next) => navigate(paths.list({ ...typeRef, cluster: next.cluster }, next.namespace || undefined)),
  })

  const kind = type?.kind ?? resource
  // What it shows, in order, for ↑/↓ on the object opened from it.
  const key = typeKey({ group, resource })
  const remember = useCallback((rows: ClusterObject[]) => rememberListRows(key, { cluster, namespace }, rows), [key, cluster, namespace])
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        crumbs={[
          { label: "Explore", to: paths.explore(cluster.includes("*") ? DEFAULT_CLUSTER : cluster) },
          // A list of every cluster has no one explorer to go back to.
          cluster.includes("*") ? { label: cluster === "*" ? "All clusters" : cluster } : { label: cluster, to: paths.explore(cluster) },
          { label: kind },
        ]}
        title={kind}
        description={
          <>
            <span className="font-mono">{typeKey({ group, resource })}</span> · {view ? `view “${view.metadata.name}”` : type?.builtin === false ? "CRD printer columns" : "default columns"}
          </>
        }
        icon={EXPLORE_ICON}
        actions={
          <>
            {view && access?.studio && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="sm" variant="ghost" asChild>
                    <Link to={paths.studioView(view.metadata.name)}>
                      <LayoutTemplate /> Edit view
                    </Link>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Edit this type's columns, tabs and actions in the Studio</TooltipContent>
              </Tooltip>
            )}
            {!view && viewsLoaded && access?.studio && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="sm" variant="ghost" asChild>
                    <Link to={paths.newView({ group, resource })}>
                      <LayoutTemplate /> Create view
                    </Link>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Give this type its own columns, tabs and actions in the Studio</TooltipContent>
              </Tooltip>
            )}
            <CreateResourceButton list={typeRef} namespace={namespace || undefined} yaml />
          </>
        }
      />
      <ResourceTable key={`${cluster}/${typeKey({ group, resource })}/${namespace}`} query={{ ...typeRef, namespace: namespace || undefined }} actions="all" pageSize={20} details onRowsChange={remember} />
    </div>
  )
}
