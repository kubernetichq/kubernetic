import { useMemo } from "react"
import { useResourceList, useResourceLists } from "@/api/hooks"
import type { ClusterObject, K8sObject, ListQuery, ListResult } from "@/api/types"
import { indexMetrics, isNodes, METRICS_GROUP, METRICS_VERSION } from "@/lib/usage"

export interface PodMetrics {
  loading: boolean
  /** PodMetrics by cluster and namespace (`indexMetrics`). */
  index: Map<string, K8sObject[]>
  /** Why usage is unknown where it is: no metrics-server, or no access to it. Per cluster when a fan-out got some. */
  unavailable: Map<string, string>
  /** Said of every cluster at once, when none answered. */
  note?: string
}

type Of = "pods" | "nodes"

const noteOf = (status: number | undefined, of: Of = "pods") =>
  status === 404 ? "No metrics-server on this cluster" : status === 403 ? `You may not read metrics-server's ${of === "nodes" ? "node" : "pod"} metrics here` : "metrics-server didn't answer"

/** The PodMetrics (or NodeMetrics) list of a cluster (or glob) and a namespace, as the user. */
export const metricsQuery = (cluster: string, namespace?: string, of: Of = "pods"): ListQuery => ({
  cluster,
  namespace: of === "nodes" ? undefined : namespace,
  group: METRICS_GROUP,
  version: METRICS_VERSION,
  resource: of,
})

function combine(results: { isPending: boolean; error: unknown; data?: ListResult }[], of?: Of): PodMetrics {
  const items: ClusterObject[] = []
  const unavailable = new Map<string, string>()
  let note: string | undefined
  for (const r of results) {
    if (r.error) note = noteOf((r.error as { status?: number }).status, of)
    for (const e of r.data?.errors ?? []) unavailable.set(e.cluster, noteOf(e.status, of))
    items.push(...(r.data?.items ?? []))
  }
  return { loading: results.some((r) => r.isPending), index: indexMetrics(items), unavailable, note }
}

/**
 * metrics-server's usage for the pods of a list, as `kubectl top` reads it:
 * one PodMetrics list for its cluster (or fan-out) and namespace; for a
 * list of Nodes, their NodeMetrics. The Metrics API can't be watched: the
 * list is polled while on screen (`listFreshness`).
 */
export function usePodMetrics(query: ListQuery | null): PodMetrics {
  const on = !!query
  const of: Of = query && isNodes(query) ? "nodes" : "pods"
  const { isPending, error, data } = useResourceList(query ? metricsQuery(query.cluster, query.namespace, of) : null)
  return useMemo(() => combine(on ? [{ isPending, error, data }] : [], of), [on, of, isPending, error, data])
}

/** The same, for pods in any of several clusters and namespaces (an object's pods, which a Flux release may spread). */
export function usePodMetricsOf(pods: ClusterObject[]): PodMetrics {
  const scopes = [...new Set(pods.map((p) => `${p.$cluster}\n${p.metadata.namespace ?? ""}`))].sort()
  const lists = useResourceLists(scopes.map((s) => {
    const [cluster, ns] = s.split("\n")
    return metricsQuery(cluster, ns || undefined)
  }))
  return combine(lists)
}
