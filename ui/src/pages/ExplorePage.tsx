import { useMemo, useState } from "react"
import { Link, useParams } from "react-router"
import { useDiscovery, useResource } from "@/api/hooks"
import { IDP_TYPES } from "@/api/idpHooks"
import type { Cluster } from "@/api/idp"
import type { ResourceType } from "@/api/types"
import { Age } from "@/components/atoms/Age"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { SearchInput } from "@/components/molecules/SearchInput"
import { Skeleton } from "@/components/ui/skeleton"
import { paths } from "@/lib/routing"

/**
 * Every API resource a cluster serves — built-ins and CRDs alike. Nothing here
 * is configured: it is `kubectl api-resources`, clickable.
 */
export function ExplorePage() {
  const { cluster = "" } = useParams()
  const [q, setQ] = useState("")
  const discovery = useDiscovery(cluster)
  const clusterObj = useResource({ ...IDP_TYPES.clusters, name: cluster })
  const c = clusterObj.data as unknown as (Cluster & { $cluster: string }) | undefined

  const groups = useMemo(() => {
    const m = new Map<string, ResourceType[]>()
    const needle = q.toLowerCase()
    for (const t of discovery.data ?? []) {
      if (needle && ![t.kind, t.resource, t.group, ...(t.shortNames ?? [])].some((s) => s.toLowerCase().includes(needle))) continue
      const key = t.group || "core"
      m.set(key, [...(m.get(key) ?? []), t])
    }
    return [...m].sort(([a], [b]) => (a === "core" ? -1 : b === "core" ? 1 : a.localeCompare(b)))
  }, [discovery.data, q])

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[{ label: "Explore" }, { label: cluster }]}
        title={c?.spec.displayName ?? cluster}
        icon={c?.spec.provider ?? "globe"}
        description={
          c && (
            <span className="flex flex-wrap items-center gap-2">
              <ClusterBadge name={cluster} environment={c.spec.environment} />
              <span>{c.spec.provider.toUpperCase()} · {c.spec.region}</span>
              <span className="font-mono text-xs">{c.status?.kubernetesVersion}</span>
              <StatusBadge value={c.status?.phase} />
              <span className="text-xs">heartbeat <Age timestamp={c.status?.lastHeartbeat} /> ago</span>
            </span>
          )
        }
      />
      {c?.status?.message && <p className="text-sm text-muted-foreground">{c.status.message}</p>}
      {discovery.isError ? (
        <ErrorState error={discovery.error} />
      ) : (
        <>
          <SearchInput value={q} onChange={setQ} placeholder="Filter resource types (kind, group, short name)…" className="max-w-md" />
          {discovery.isPending ? (
            <div className="grid gap-3 md:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>
          ) : (
            <div className="columns-1 gap-4 md:columns-2 xl:columns-3">
              {groups.map(([group, types]) => (
                <section key={group} className="mb-4 break-inside-avoid rounded-xl border bg-card p-3">
                  <h2 className="mb-2 flex items-center gap-2 px-1 text-xs font-semibold text-muted-foreground">
                    <span className="font-mono">{group}</span>
                    {!types[0].builtin && <span className="rounded border px-1 text-[10px] tracking-wide uppercase">CRD</span>}
                  </h2>
                  <ul>
                    {types.map((t) => (
                      <li key={t.resource}>
                        <Link to={paths.list({ cluster, group: t.group, version: t.version, resource: t.resource })} className="flex items-center gap-2 rounded-md px-1 py-1.5 text-sm hover:bg-accent">
                          <DynamicIcon name={iconForKind(t.kind, t.group)} className="text-muted-foreground" />
                          <span>{t.kind}</span>
                          {t.shortNames?.[0] && <span className="font-mono text-[11px] text-muted-foreground">{t.shortNames[0]}</span>}
                          <span className="ml-auto font-mono text-[11px] text-muted-foreground">{t.version}{t.namespaced ? "" : " · cluster"}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
