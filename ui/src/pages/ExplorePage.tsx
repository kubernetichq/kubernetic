import { useNavigate, useParams } from "react-router"
import { useResource } from "@/api/hooks"
import { IDP_TYPES } from "@/api/idpHooks"
import { useScreenScope } from "@/app/scope"
import { EXPLORE_ICON } from "@/components/atoms/DynamicIcon"
import { PageHeader } from "@/components/molecules/PageHeader"
import { ClusterResources } from "@/components/organisms/ClusterResources"
import { DetailsPanelProvider } from "@/components/organisms/detailsPanel"
import { ResourceDetail } from "@/components/organisms/ResourceDetail"
import { Skeleton } from "@/components/ui/skeleton"
import { paths } from "@/lib/routing"

/**
 * A cluster's own page: its `Cluster` resource on the hub, opening on the
 * Resources tab (every type it serves). It is also where that resource's
 * detail links lead. A cluster whose `Cluster` the user can't read, or that
 * has none, still gets its resources.
 */
export function ExplorePage() {
  const { cluster = "" } = useParams()
  const navigate = useNavigate()
  const ref = { ...IDP_TYPES.clusters, name: cluster }
  const clusterObj = useResource(ref)
  useScreenScope({
    uses: { cluster: true, namespace: false },
    pinned: { cluster },
    singleCluster: true,
    onChange: (next) => next.cluster !== cluster && navigate(paths.explore(next.cluster)),
  })

  return (
    <div className="flex flex-col gap-4">
      <PageHeader icon={EXPLORE_ICON} crumbs={[{ label: "Explore" }, { label: cluster }]} favorite="Explore" />
      {clusterObj.isPending ? (
        <Skeleton className="h-64" />
      ) : clusterObj.isError ? (
        <ClusterResources cluster={cluster} />
      ) : (
        <DetailsPanelProvider>
          <ResourceDetail key={cluster} objRef={ref} titled />
        </DetailsPanelProvider>
      )}
    </div>
  )
}
