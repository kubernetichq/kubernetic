import { Navigate, useNavigate, useParams, useSearchParams } from "react-router"
import { useScreenScope } from "@/app/scope"
import { PageHeader } from "@/components/molecules/PageHeader"
import { DetailsPanelProvider } from "@/components/organisms/detailsPanel"
import { ResourceDetail } from "@/components/organisms/ResourceDetail"
import { CLUSTER_SCOPED, isClusterObject, paths, segmentToGroup } from "@/lib/routing"
import { typeKey } from "@/lib/k8s"

export function ResourceDetailPage() {
  const p = useParams()
  const navigate = useNavigate()
  // The open tab is in the URL (`?tab=view:metrics`), to link to and to come back to.
  const [params, setParams] = useSearchParams()
  const tab = params.get("tab") ?? undefined
  const setTab = (next: string) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        p.set("tab", next)
        return p
      },
      { replace: true },
    )
  const ref = {
    cluster: p.cluster!,
    group: segmentToGroup(p.group!),
    version: p.version!,
    resource: p.resource!,
    namespace: p.namespace === CLUSTER_SCOPED ? undefined : p.namespace,
    name: p.name!,
  }
  // The scope shows where the object is; picking another lists its type there.
  useScreenScope({
    uses: { cluster: true, namespace: !!ref.namespace },
    pinned: { cluster: ref.cluster, ...(ref.namespace ? { namespace: ref.namespace } : {}) },
    onChange: (next) => navigate(paths.list({ ...ref, cluster: next.cluster }, next.namespace || undefined)),
  })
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
        <ResourceDetail key={paths.object(ref)} objRef={ref} tab={tab} onTabChange={setTab} />
      </DetailsPanelProvider>
    </div>
  )
}
