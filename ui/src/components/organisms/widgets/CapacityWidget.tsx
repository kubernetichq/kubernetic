import { useResourceList } from "@/api/hooks"
import type { CapacityWidget as CapacityWidgetSpec, Query } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { CapacityCard, type CapacityPart } from "@/components/molecules/CapacityCard"
import { sumAndCount } from "@/lib/quantity"
import { isSkipped, matchesWhere } from "@/lib/where"
import { useBound, useBoundQuery } from "./pageState"

interface Listed {
  loading: boolean
  /** Undefined while loading or when it can't be known (`note` says why). */
  items?: ClusterObject[]
  note?: string
  /** Clusters that failed to answer at all. */
  unreachable: number
}

const statusText = (status: number | undefined, what: string) =>
  status === 403 ? `No access to ${what}` : status === 404 ? (what === "metrics" ? "No metrics-server" : `${what} not served`) : "Failed to load"

/** What `query` lists, filtered by its `where`; nothing to list while `query` is null. */
function useListed(query: Query | null, what: string): Listed {
  const list = useResourceList(query)
  if (!query) return { loading: false, note: "Waiting for input", unreachable: 0 }
  if (list.isPending) return { loading: true, unreachable: 0 }
  if (list.isError) return { loading: false, note: statusText((list.error as { status?: number }).status, what), unreachable: 0 }
  const errors = list.data.errors
  // A cluster that answers for its nodes but not for this (no metrics-server there) would
  // make it read low: show it as unknown rather than as a partial sum.
  const unserved = errors.filter((e) => e.status === 404 || e.status === 403)
  if (unserved.length) return { loading: false, note: `${statusText(unserved[0].status, what)} on ${unserved.map((e) => e.cluster).join(", ")}`, unreachable: 0 }
  return { loading: false, items: list.data.items.filter((o) => matchesWhere(o, query.where)), unreachable: errors.length }
}

function sumOf(l: Listed, path: string): CapacityPart & { unset?: number } {
  if (!l.items) return { note: l.note }
  const { sum, unset } = sumAndCount(l.items, path)
  return { value: sum, unset }
}

const podKey = (o: ClusterObject) => `${o.$cluster}/${o.metadata.namespace}/${o.metadata.name}`

/**
 * CPU or memory of the nodes in a cluster, or of one node: their
 * allocatable, the requests and limits of the running pods its namespace,
 * label selector and filter pick, and metrics-server's usage.
 */
export function CapacityWidget({ widget }: { widget: CapacityWidgetSpec }) {
  const r = widget.resource
  const nodeBinding = useBound(widget.node)
  const node = !nodeBinding.missing.length && nodeBinding.value && typeof nodeBinding.value === "object" ? (nodeBinding.value as unknown as ClusterObject) : undefined
  const name = node?.metadata.name

  const selection = useBoundQuery<Query>({
    cluster: widget.cluster ?? "{{scope.cluster}}",
    namespace: widget.namespace,
    labelSelector: widget.labelSelector,
    where: widget.where,
    group: "",
    version: "v1",
    resource: "pods",
  })
  const waiting = selection.missing.length > 0
  const sel = selection.value
  const cluster = node?.$cluster ?? sel.cluster
  // The selection leaves some running pods out: "used" is then theirs alone, and nothing is available.
  const narrowed = !!sel.namespace || !!sel.labelSelector || !!sel.where?.some((w) => !isSkipped(w))

  const nodes: Query = { cluster, group: "", version: "v1", resource: "nodes", where: name ? [{ path: "metadata.name", op: "eq", value: name }] : undefined }
  const pods: Query = {
    ...sel,
    cluster,
    namespace: sel.namespace || undefined,
    labelSelector: sel.labelSelector || undefined,
    where: [
      { path: "spec.nodeName", op: "exists" },
      { path: "status.phase", op: "notin", value: ["Succeeded", "Failed"] },
      ...(name ? [{ path: "spec.nodeName", op: "eq" as const, value: name }] : []),
      ...(sel.where ?? []),
    ],
  }
  const nodeMetrics: Query = { ...nodes, group: "metrics.k8s.io", version: "v1beta1" }
  const podMetrics: Query = { cluster, namespace: pods.namespace, labelSelector: pods.labelSelector, group: "metrics.k8s.io", version: "v1beta1", resource: "pods" }

  const total = useListed(waiting ? null : nodes, "nodes")
  const podList = useListed(waiting ? null : pods, "pods")
  const usage = useListed(waiting ? null : narrowed ? podMetrics : nodeMetrics, "metrics")

  let used: CapacityPart
  if (!narrowed) used = sumOf(usage, `usage.${r}`)
  else if (!usage.items || !podList.items) used = { note: usage.note ?? podList.note }
  else {
    // Only the pods the selection picks: PodMetrics carry no spec to filter on.
    const picked = new Set(podList.items.map(podKey))
    used = sumOf({ ...usage, items: usage.items.filter((m) => picked.has(podKey(m))) }, `containers[*].usage.${r}`)
    used.note = "Measured now by metrics-server: these pods' own usage"
  }

  const title = useBound(widget.title).value
  const parts = [total, podList, usage]
  const unreachable = Math.max(...parts.map((p) => p.unreachable))
  const totalSum = sumOf(total, `status.allocatable.${r}`)
  return (
    <CapacityCard
      label={title || `${r === "cpu" ? "CPU" : "Memory"} · ${name ?? "all nodes"}`}
      icon={r === "cpu" ? "cpu" : "memory-stick"}
      unit={r === "cpu" ? "cpu" : "bytes"}
      total={totalSum.value}
      requested={sumOf(podList, `spec.containers[*].resources.requests.${r}`)}
      limits={sumOf(podList, `spec.containers[*].resources.limits.${r}`)}
      used={used}
      narrowed={narrowed}
      loading={parts.some((p) => p.loading)}
      error={totalSum.value === undefined && !total.loading ? total.note : undefined}
      hint={unreachable ? `${unreachable} cluster${unreachable > 1 ? "s" : ""} unreachable` : undefined}
    />
  )
}
