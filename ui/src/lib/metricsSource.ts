import type { Cluster, ClusterMetricsSource, ClusterSpec } from "@/api/idp"
import type { RouteRef, ServiceRef } from "@/api/types"

/** A `Cluster`'s `spec.metrics`; anything but a list (a hand-edited object) is none, as the backend reads it. */
export function metricsSources(metrics: ClusterSpec["metrics"] | null | undefined): ClusterMetricsSource[] {
  return Array.isArray(metrics) ? metrics : []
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

/** The Prometheus a cluster's query went to. */
export interface MetricsOrigin {
  cluster: string
  target: ClusterMetricsSource
}

/** Where the PromQL from `source` goes on each of `names` (see `metricsTarget`): those with no monitoring left out. */
export function metricsOrigins(clusters: Cluster[], names: string[], source?: string): MetricsOrigin[] {
  return names.flatMap((name) => {
    const target = metricsTarget(clusters.find((c) => c.metadata.name === name)?.spec.metrics, source)
    return target ? [{ cluster: name, target }] : []
  })
}

/** Seconds as Prometheus' UI writes a range: `1h`, `30m`, `7d`, in the largest unit that divides them. */
export function promDuration(seconds: number): string {
  for (const [unit, s] of [["w", 604800], ["d", 86400], ["h", 3600], ["m", 60]] as const) if (seconds >= s && seconds % s === 0) return `${seconds / s}${unit}`
  return `${seconds}s`
}

/**
 * `query` over the last `seconds` in the UI of the Prometheus (or Thanos
 * Querier) a Route reaches: what the browser can open itself, with the
 * user's own sign-in there. A Service has none: it is reached only through
 * the API server, as the user.
 */
export function promGraphUrl(route: RouteRef, query: string, seconds: number): string {
  const q = new URLSearchParams({ "g0.expr": query, "g0.tab": "0", "g0.range_input": promDuration(seconds) })
  return `https://${route.host}/graph?${q}`
}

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
