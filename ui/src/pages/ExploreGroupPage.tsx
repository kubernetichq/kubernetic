import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { useDiscovery } from "@/api/hooks"
import { useScope, useScreenScope } from "@/app/scope"
import { iconForKind } from "@/components/atoms/DynamicIcon"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { ResourceTable } from "@/components/organisms/ResourceTable"
import { WidgetFrame } from "@/components/organisms/widgets/WidgetFrame"
import { Skeleton } from "@/components/ui/skeleton"
import { typeKey } from "@/lib/k8s"
import { paths, segmentToGroup } from "@/lib/routing"

/**
 * One API group of a cluster: a table for each type it serves, one below the
 * other. Namespaced types list the scope's namespace (or the URL's), the rest
 * the whole cluster.
 */
export function ExploreGroupPage() {
  const params = useParams()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const { scope } = useScope()
  const cluster = params.cluster ?? ""
  const group = segmentToGroup(params.group ?? "core")
  const label = group || "core"
  const namespace = search.get("namespace") ?? scope.namespace

  const discovery = useDiscovery(cluster)
  const types = (discovery.data ?? []).filter((t) => t.group === group)
  useScreenScope({
    uses: { cluster: true, namespace: types.some((t) => t.namespaced) },
    pinned: { cluster, namespace },
    singleCluster: true,
    onChange: (next) => navigate(paths.exploreGroup(next.cluster, group, next.namespace || undefined)),
  })

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        crumbs={[{ label: "Explore", to: paths.explore(cluster) }, { label: cluster, to: paths.explore(cluster) }, ...(namespace ? [{ label: namespace }] : []), { label }]}
        title={<span className="font-mono">{label}</span>}
        description={discovery.data && `${types.length} resource type${types.length === 1 ? "" : "s"}${types[0] && !types[0].builtin ? " · CRD" : ""}`}
        icon={iconForKind(types[0]?.kind, group)}
      />
      {discovery.isError ? (
        <ErrorState error={discovery.error} />
      ) : discovery.isPending ? (
        <Skeleton className="h-64" />
      ) : types.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <span className="font-mono">{cluster}</span> serves no types in <span className="font-mono">{label}</span>.
        </p>
      ) : (
        types.map((t) => {
          const typeRef = { cluster, group: t.group, version: t.version, resource: t.resource }
          const ns = t.namespaced ? namespace : ""
          return (
            <WidgetFrame
              key={t.resource}
              title={t.kind}
              description={`${typeKey(t)} · ${t.version}${t.namespaced ? "" : " · cluster"}`}
              actions={
                <Link to={paths.list(typeRef, ns || undefined)} className="text-xs text-muted-foreground hover:text-foreground hover:underline">
                  Open list
                </Link>
              }
            >
              <ResourceTable key={`${cluster}/${typeKey(t)}/${ns}`} query={{ ...typeRef, namespace: ns || undefined }} actions="all" details />
            </WidgetFrame>
          )
        })
      )}
    </div>
  )
}
