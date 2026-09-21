import { useParams, useSearchParams } from "react-router"
import { useDiscovery, useResourceList } from "@/api/hooks"
import { useClusters, useResourceView } from "@/api/idpHooks"
import { HUB_CLUSTER } from "@/api/idp"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { iconForKind } from "@/components/atoms/DynamicIcon"
import { PageHeader } from "@/components/molecules/PageHeader"
import { SelectField } from "@/components/molecules/SelectField"
import { CreateResourceButton } from "@/components/organisms/CreateResourceButton"
import { ResourceTable } from "@/components/organisms/ResourceTable"
import { typeKey } from "@/lib/k8s"
import { paths, segmentToGroup } from "@/lib/routing"
import { useNavigate } from "react-router"

/** Any resource type, in one cluster or across the fleet (`*`). */
export function ResourceListPage() {
  const params = useParams()
  const [search, setSearch] = useSearchParams()
  const navigate = useNavigate()
  const cluster = params.cluster ?? "*"
  const group = segmentToGroup(params.group ?? "core")
  const version = params.version ?? "v1"
  const resource = params.resource ?? "pods"
  const namespace = search.get("namespace") ?? ""
  const typeRef = { cluster, group, version, resource }

  const discovery = useDiscovery(cluster.includes("*") ? HUB_CLUSTER : cluster)
  const type = discovery.data?.find((t) => t.group === group && t.resource === resource)
  const view = useResourceView(group, resource)
  const { clusters } = useClusters()
  const namespaces = useResourceList(type?.namespaced ? { cluster, group: "", version: "v1", resource: "namespaces" } : null, { watch: false })

  const kind = type?.kind ?? resource
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        crumbs={[{ label: "Explore", to: paths.explore(cluster.includes("*") ? HUB_CLUSTER : cluster) }, { label: cluster === "*" ? "All clusters" : cluster }, { label: typeKey({ group, resource }) }]}
        title={kind}
        description={
          <>
            <span className="font-mono">{typeKey({ group, resource })}</span> · {view ? `view “${view.metadata.name}”` : type?.builtin === false ? "CRD printer columns" : "default columns"}
          </>
        }
        icon={view?.spec.icon ?? iconForKind(type?.kind, type?.group)}
        actions={<CreateResourceButton list={typeRef} namespace={namespace || undefined} yaml />}
      />
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          label="Cluster"
          className="w-64"
          value={cluster}
          onChange={(c) => navigate(paths.list({ ...typeRef, cluster: c }, namespace || undefined))}
          options={[{ value: "*", label: "All clusters" }, ...clusters.map((c) => ({ value: c.metadata.name, label: <ClusterBadge name={c.metadata.name} environment={c.spec.environment} /> }))]}
        />
        {type?.namespaced && (
          <SelectField
            label="Namespace"
            className="w-56"
            value={namespace}
            onChange={(ns) => setSearch(ns ? { namespace: ns } : {})}
            options={[{ value: "", label: "All namespaces" }, ...[...new Set((namespaces.data?.items ?? []).map((n) => n.metadata.name))].sort().map((n) => ({ value: n, label: n }))]}
          />
        )}
      </div>
      <ResourceTable key={`${cluster}/${typeKey({ group, resource })}/${namespace}`} query={{ ...typeRef, namespace: namespace || undefined }} actions="all" pageSize={20} details />
    </div>
  )
}
