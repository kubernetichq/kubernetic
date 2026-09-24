import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import { useDiscovery } from "@/api/hooks"
import { useScope, useScreenScope } from "@/app/scope"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { ResourceTable } from "@/components/organisms/ResourceTable"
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
        <>
          {types.length > 1 && (
            <nav className="flex flex-wrap gap-1.5">
              {types.map((t) => (
                <a key={t.resource} href={`#${t.resource}`} className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-accent">
                  <DynamicIcon name={iconForKind(t.kind, t.group)} className="size-3.5 text-muted-foreground" />
                  {t.kind}
                </a>
              ))}
            </nav>
          )}
          {types.map((t) => {
            const typeRef = { cluster, group: t.group, version: t.version, resource: t.resource }
            const ns = t.namespaced ? namespace : ""
            return (
              <section key={t.resource} id={t.resource} className="flex scroll-mt-4 flex-col gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <DynamicIcon name={iconForKind(t.kind, t.group)} className="text-muted-foreground" />
                  <Link to={paths.list(typeRef, ns || undefined)} className="hover:underline">
                    {t.kind}
                  </Link>
                  <span className="font-mono text-[11px] font-normal text-muted-foreground">
                    {typeKey(t)} · {t.version}
                    {t.namespaced ? "" : " · cluster"}
                  </span>
                </h2>
                <ResourceTable key={`${cluster}/${typeKey(t)}/${ns}`} query={{ ...typeRef, namespace: ns || undefined }} actions="all" details />
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}
