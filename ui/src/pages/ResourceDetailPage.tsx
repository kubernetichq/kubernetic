import { Navigate, useParams } from "react-router"
import { PageHeader } from "@/components/molecules/PageHeader"
import { DetailsPanelProvider } from "@/components/organisms/detailsPanel"
import { ResourceDetail } from "@/components/organisms/ResourceDetail"
import { CLUSTER_SCOPED, isClusterObject, paths, segmentToGroup } from "@/lib/routing"
import { typeKey } from "@/lib/k8s"

export function ResourceDetailPage() {
  const p = useParams()
  const ref = {
    cluster: p.cluster!,
    group: segmentToGroup(p.group!),
    version: p.version!,
    resource: p.resource!,
    namespace: p.namespace === CLUSTER_SCOPED ? undefined : p.namespace,
    name: p.name!,
  }
  // One page per cluster: its explorer.
  if (isClusterObject(ref)) return <Navigate to={paths.explore(ref.name)} replace />
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        crumbs={[
          { label: "Explore", to: paths.explore(ref.cluster) },
          { label: ref.cluster, to: paths.explore(ref.cluster) },
          { label: typeKey(ref), to: paths.list(ref, ref.namespace) },
          ...(ref.namespace ? [{ label: ref.namespace, to: paths.list(ref, ref.namespace) }] : []),
          { label: ref.name },
        ]}
      />
      <DetailsPanelProvider>
        <ResourceDetail key={paths.object(ref)} objRef={ref} />
      </DetailsPanelProvider>
    </div>
  )
}
