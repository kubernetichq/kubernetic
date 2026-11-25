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

/** What a source may be called: a DNS label, as the backend checks it. */
export const SOURCE_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/

/** Words of a Service's name that say it is a Prometheus, not whose: `crunchy-prometheus` is `crunchy`'s. */
const GENERIC = new Set(["prometheus", "prom", "thanos", "querier", "query", "server", "k8s", "kube", "operated", "stack", "monitoring", "metrics"])

/** Makes typed text a DNS label as far as it can: lower case, `-` for the rest, no `-` at either end. */
export const toSourceName = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 63)
    .replace(/^-+|-+$/g, "")

/**
 * The name a found Prometheus gets as a source: its Service's (or Route's)
 * name without the words that only say it is one (`crunchy-prometheus` is
 * `crunchy`, what the seed's Crunchy charts ask for), else its namespace's,
 * made unique among `taken` by a number.
 */
export function sourceNameFor(m: { service?: ServiceRef; route?: RouteRef }, taken: Iterable<string>): string {
  const ref = m.route ?? m.service
  const own = toSourceName((ref?.name ?? "").split(/[-_.]/).filter((w) => !GENERIC.has(w.toLowerCase())).join("-"))
  const base = own || toSourceName(ref?.namespace ?? "") || "metrics"
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let i = 2; ; i++) {
    const name = `${base.slice(0, 60)}-${i}`
    if (!used.has(name)) return name
  }
}

/** What is wrong with a `spec.metrics`' sources' names, for a form to say before it saves; undefined when nothing. */
export function metricsSourcesProblem(m: ClusterMetrics | null | undefined): string | undefined {
  const seen = new Set<string>()
  for (const s of m?.sources ?? []) {
    if (!SOURCE_NAME.test(s.name)) return `"${s.name}" can't name a source: lower-case letters, digits and -, at most 63`
    if (seen.has(s.name)) return `Two sources are named "${s.name}"`
    seen.add(s.name)
  }
}
