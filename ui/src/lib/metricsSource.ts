import type { Cluster, ClusterMetricsSource, ClusterSpec } from "@/api/idp"
import type { RouteRef, ServiceRef } from "@/api/types"

/**
 * A `Cluster`'s `spec.metrics` as the list it is: a single object (as
 * Clusters were written before the list) is its only entry.
 */
export function metricsSources(metrics: ClusterSpec["metrics"] | null | undefined): ClusterMetricsSource[] {
  if (!metrics) return []
  return Array.isArray(metrics) ? metrics : [metrics]
}

/** The entry that answers queries naming no source: the one marked `default`, else the only one. */
export function defaultSource(list: ClusterMetricsSource[]): ClusterMetricsSource | undefined {
  return list.find((s) => s.default) ?? (list.length === 1 ? list[0] : undefined)
}

/**
 * Where a cluster's PromQL from `source` goes, as the backend resolves it
 * (`domain.ClusterMetricsOf`): the entry of `spec.metrics` of that name, else
 * its default (a source a cluster doesn't name is in its default
 * Prometheus). Undefined when that names no Service or Route: no monitoring
 * set up for it.
 */
export function metricsTarget(metrics: ClusterSpec["metrics"] | null | undefined, source?: string): ClusterMetricsSource | undefined {
  const list = metricsSources(metrics)
  const target = (source ? list.find((s) => s.name === source) : undefined) ?? defaultSource(list)
  return target && (target.service || target.route) ? target : undefined
}

/** Whether `cluster` has monitoring set up for `source` (see `metricsTarget`). */
export const hasMetrics = (cluster: Cluster, source?: string) => !!metricsTarget(cluster.spec.metrics, source)

/** What a source may be called, as the backend checks it: `namespace/name`, or a DNS label of one's own. */
export const SOURCE_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?(\/[a-z0-9]([-.a-z0-9]{0,251}[a-z0-9])?)?$/

/**
 * The name a found Prometheus gets: `namespace/name` of its Service or
 * Route, unique on the cluster as it is. Another is written in the Cluster's
 * YAML.
 */
export function sourceNameFor(m: { service?: ServiceRef; route?: RouteRef }): string {
  const ref = m.route ?? m.service
  return `${ref?.namespace ?? ""}/${ref?.name ?? ""}`
}

/** What is wrong with a `spec.metrics`, for a form to say before it saves; undefined when nothing. */
export function metricsSourcesProblem(list: ClusterMetricsSource[] | null | undefined): string | undefined {
  const seen = new Set<string>()
  let defaults = 0
  for (const s of list ?? []) {
    if (s.default) defaults++
    if (s.name === undefined) continue
    if (!SOURCE_NAME.test(s.name)) return `"${s.name}" can't name a source: namespace/name, or a DNS label`
    if (seen.has(s.name)) return `Two sources are named "${s.name}"`
    seen.add(s.name)
  }
  if (defaults > 1) return "Only one source can be the default"
}
