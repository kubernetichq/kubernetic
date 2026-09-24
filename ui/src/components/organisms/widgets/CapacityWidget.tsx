import { useResourceList } from "@/api/hooks"
import type { CapacityWidget as CapacityWidgetSpec, Query } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { useScope } from "@/app/scope"
import { CapacityCard } from "@/components/molecules/CapacityCard"
import { sumAndCount } from "@/lib/quantity"
import { matchesWhere } from "@/lib/where"
import { useBound } from "./pageState"

interface Part {
  loading: boolean
  /** Undefined while loading or when it can't be known (`note` says why). */
  sum?: number
  /** Values that weren't quantities, e.g. containers without a limit. */
  unset?: number
  note?: string
  /** Clusters that failed to answer at all. */
  unreachable: number
}

const statusText = (status: number | undefined, what: string) =>
  status === 403 ? `No access to ${what}` : status === 404 ? (what === "metrics" ? "No metrics-server" : `${what} not served`) : "Failed to load"

/** Sums `path` over what `query` lists. */
function usePart(query: Query, path: string, what: string): Part {
  const list = useResourceList(query)
  if (list.isPending) return { loading: true, unreachable: 0 }
  if (list.isError) return { loading: false, note: statusText((list.error as { status?: number }).status, what), unreachable: 0 }
  const errors = list.data.errors
  // A cluster that answers for its nodes but not this part (no metrics-server there) would
  // make it read low: show it as unknown rather than as a partial sum.
  const unserved = errors.filter((e) => e.status === 404 || e.status === 403)
  if (unserved.length) return { loading: false, note: `${statusText(unserved[0].status, what)} on ${unserved.map((e) => e.cluster).join(", ")}`, unreachable: 0 }
  const items = list.data.items.filter((o) => matchesWhere(o, query.where))
  return { loading: false, ...sumAndCount(items, path), unreachable: errors.length }
}

/**
 * CPU or memory of every node in the scope's cluster, or of one node: their
 * allocatable, running pods' requests and limits, and metrics-server's usage.
 */
export function CapacityWidget({ widget }: { widget: CapacityWidgetSpec }) {
  const { scope } = useScope()
  const bound = useBound(widget.node)
  const node = !bound.missing.length && bound.value && typeof bound.value === "object" ? (bound.value as unknown as ClusterObject) : undefined
  const cluster = node?.$cluster ?? scope.cluster
  const name = node?.metadata.name
  const r = widget.resource

  const nodes: Query = { cluster, group: "", version: "v1", resource: "nodes", where: name ? [{ path: "metadata.name", op: "eq", value: name }] : undefined }
  const pods: Query = {
    cluster,
    group: "",
    version: "v1",
    resource: "pods",
    where: [
      { path: "spec.nodeName", op: "exists" },
      { path: "status.phase", op: "notin", value: ["Succeeded", "Failed"] },
      ...(name ? [{ path: "spec.nodeName", op: "eq" as const, value: name }] : []),
    ],
  }
  const metrics: Query = { ...nodes, group: "metrics.k8s.io", version: "v1beta1" }

  const total = usePart(nodes, `status.allocatable.${r}`, "nodes")
  const requested = usePart(pods, `spec.containers[*].resources.requests.${r}`, "pods")
  const limits = usePart(pods, `spec.containers[*].resources.limits.${r}`, "pods")
  const used = usePart(metrics, `usage.${r}`, "metrics")

  const title = useBound(widget.title).value
  const parts = [total, requested, limits, used]
  const unreachable = Math.max(...parts.map((p) => p.unreachable))
  return (
    <CapacityCard
      label={title || `${r === "cpu" ? "CPU" : "Memory"} · ${name ?? "all nodes"}`}
      icon={r === "cpu" ? "cpu" : "memory-stick"}
      unit={r === "cpu" ? "cpu" : "bytes"}
      total={total.sum}
      requested={{ value: requested.sum, note: requested.note }}
      limits={{ value: limits.sum, note: limits.note, unset: limits.unset }}
      used={{ value: used.sum, note: used.note }}
      loading={parts.some((p) => p.loading)}
      error={total.sum === undefined && !total.loading ? total.note : undefined}
      hint={unreachable ? `${unreachable} cluster${unreachable > 1 ? "s" : ""} unreachable` : undefined}
    />
  )
}
