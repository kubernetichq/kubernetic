import type { Cluster, ClusterMetrics, ClusterMetricsSource } from "@/api/idp"
import type { RouteRef, ServiceRef } from "@/api/types"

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

/** What a source may be called, as the backend checks it: `namespace/name`, or a DNS label of one's own. */
export const SOURCE_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?(\/[a-z0-9]([-.a-z0-9]{0,251}[a-z0-9])?)?$/

/**
 * The name a found Prometheus gets as a source: `namespace/name` of its
 * Service or Route, unique on the cluster as it is. Another is written in the
 * Cluster's YAML.
 */
export function sourceNameFor(m: { service?: ServiceRef; route?: RouteRef }): string {
  const ref = m.route ?? m.service
  return `${ref?.namespace ?? ""}/${ref?.name ?? ""}`
}

/** What is wrong with a `spec.metrics`' sources' names, for a form to say before it saves; undefined when nothing. */
export function metricsSourcesProblem(m: ClusterMetrics | null | undefined): string | undefined {
  const seen = new Set<string>()
  for (const s of m?.sources ?? []) {
    if (!SOURCE_NAME.test(s.name)) return `"${s.name}" can't name a source: namespace/name, or a DNS label`
    if (seen.has(s.name)) return `Two sources are named "${s.name}"`
    seen.add(s.name)
  }
}
