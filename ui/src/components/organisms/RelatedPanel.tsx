import { ArrowUpRight } from "lucide-react"
import { Link } from "react-router"
import { useDiscovery } from "@/api/hooks"
import type { ClusterObject, ListQuery } from "@/api/types"
import type { Where } from "@/api/idp"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { EmptyState } from "@/components/atoms/EmptyState"
import { parseApiVersion, selectorToString } from "@/lib/k8s"
import { paths } from "@/lib/routing"
import { ResourceTable } from "./ResourceTable"

interface Related {
  title: string
  query: ListQuery
  where?: Where[]
}

const q = (cluster: string, group: string, version: string, resource: string, extra: Partial<ListQuery> = {}): ListQuery => ({ cluster, group, version, resource, ...extra })

/** Objects connected to this one: what it owns, selects, schedules or deploys. */
export function relatedOf(obj: ClusterObject): Related[] {
  const c = obj.$cluster
  const ns = obj.metadata.namespace
  const selector = selectorToString(obj.spec?.selector?.matchLabels)
  switch (obj.kind) {
    case "Deployment":
      return [
        { title: "ReplicaSets", query: q(c, "apps", "v1", "replicasets", { namespace: ns, labelSelector: selector }) },
        { title: "Pods", query: q(c, "", "v1", "pods", { namespace: ns, labelSelector: selector }) },
      ]
    case "ReplicaSet":
    case "StatefulSet":
    case "DaemonSet":
      return [{ title: "Pods", query: q(c, "", "v1", "pods", { namespace: ns, labelSelector: selector }) }]
    case "Service":
      return obj.spec?.selector ? [{ title: "Pods behind this service", query: q(c, "", "v1", "pods", { namespace: ns, labelSelector: selectorToString(obj.spec.selector) }) }] : []
    case "Node":
      return [{ title: "Pods on this node", query: q(c, "", "v1", "pods"), where: [{ path: "spec.nodeName", op: "eq", value: obj.metadata.name }] }]
    case "Namespace":
      return [
        { title: "Deployments", query: q(c, "apps", "v1", "deployments", { namespace: obj.metadata.name }) },
        { title: "Pods", query: q(c, "", "v1", "pods", { namespace: obj.metadata.name }) },
      ]
    case "Application": {
      // Argo CD applications deploy into another cluster: follow them there.
      const dest = obj.spec?.destination
      if (!dest?.name) return []
      return [
        { title: `Deployments in ${dest.name}/${dest.namespace}`, query: q(dest.name, "apps", "v1", "deployments", { namespace: dest.namespace }) },
        { title: `StatefulSets in ${dest.name}/${dest.namespace}`, query: q(dest.name, "apps", "v1", "statefulsets", { namespace: dest.namespace }) },
        { title: `Services in ${dest.name}/${dest.namespace}`, query: q(dest.name, "", "v1", "services", { namespace: dest.namespace }) },
      ]
    }
    case "Cluster":
      return parseApiVersion(obj.apiVersion).group === "idp.kubernetic.io"
        ? [
            { title: "Nodes", query: q(obj.metadata.name, "", "v1", "nodes") },
            { title: "Namespaces", query: q(obj.metadata.name, "", "v1", "namespaces") },
          ]
        : []
    default:
      return []
  }
}

export function RelatedPanel({ obj }: { obj: ClusterObject }) {
  const discovery = useDiscovery(obj.$cluster)
  const owners = obj.metadata.ownerReferences ?? []
  const related = relatedOf(obj)
  if (!owners.length && !related.length) return <EmptyState icon="waypoints" title="No related objects" description="This object has no owner and nothing points back to it." />
  return (
    <div className="flex flex-col gap-6">
      {owners.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Controlled by</h3>
          <div className="flex flex-wrap gap-2">
            {owners.map((o) => {
              const t = discovery.data?.find((x) => x.group === parseApiVersion(o.apiVersion).group && x.kind === o.kind)
              const href = t && paths.object({ cluster: obj.$cluster, group: t.group, version: t.version, resource: t.resource, namespace: obj.metadata.namespace, name: o.name })
              const body = (
                <>
                  <DynamicIcon name={iconForKind(o.kind)} />
                  <span className="text-muted-foreground">{o.kind}</span>
                  <span className="font-mono text-xs">{o.name}</span>
                  {href && <ArrowUpRight className="size-3.5 text-muted-foreground" />}
                </>
              )
              return href ? (
                <Link key={o.uid} to={href} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-accent">
                  {body}
                </Link>
              ) : (
                <span key={o.uid} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">{body}</span>
              )
            })}
          </div>
        </section>
      )}
      {related.map((r) => (
        <section key={r.title} className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{r.title}</h3>
          <ResourceTable query={r.query} where={r.where} pageSize={5} search={false} allowDelete={false} />
        </section>
      ))}
    </div>
  )
}

