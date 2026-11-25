import type { Cluster, ClusterMetrics, ClusterMetricsSource } from "@/api/idp"

/**
 * Where a cluster's PromQL from `source` goes, as the backend resolves it
 * (`domain.ClusterMetricsOf`): the entry of `spec.metrics.sources` of that
 * name, else the default `spec.metrics` (a source a cluster doesn't name is
 * in its default Prometheus). Undefined when neither names a Service or a
 * Route: no monitoring set up for it.
 */
export function metricsTarget(metrics: ClusterMetrics | undefined, source?: string): ClusterMetrics | ClusterMetricsSource | undefined {
  const named = source ? metrics?.sources?.find((s) => s.name === source) : undefined
  const target = named ?? metrics
  return target && (target.service || target.route) ? target : undefined
}

/** Whether `cluster` has monitoring set up for `source` (see `metricsTarget`). */
export const hasMetrics = (cluster: Cluster, source?: string) => !!metricsTarget(cluster.spec.metrics, source)
