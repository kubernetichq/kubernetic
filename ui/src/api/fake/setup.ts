// What the backend's cluster setup finds (backend/internal/domain/metrics.go):
// the Services that look like a Prometheus or a Thanos Querier, best first.

import type { K8sObject, MetricsCandidate } from "../types"

const NOT_QUERY_APIS = ["operator", "exporter", "alertmanager", "pushgateway", "adapter", "kube-state", "blackbox", "reloader", "node", "grafana"]
const QUERY_PORT_NAMES = ["web", "http-web", "https-web", "http", "https", "http-query"]

type ServiceCandidate = Omit<MetricsCandidate, "reachable" | "service" | "route"> & { service: NonNullable<MetricsCandidate["service"]> }
type Found = ServiceCandidate & { headless: boolean }

function kindOf(svc: K8sObject): MetricsCandidate["kind"] | undefined {
  const labels = svc.metadata.labels ?? {}
  const names = [svc.metadata.name, labels["app.kubernetes.io/name"], labels["app.kubernetes.io/component"], labels.app].filter(Boolean).map((n) => n!.toLowerCase())
  const has = (s: string) => names.some((n) => n.includes(s))
  if (has("thanos") && (has("query") || has("querier")) && !has("frontend")) return "thanos"
  if (has("prometheus") && !NOT_QUERY_APIS.some((s) => names[0].includes(s))) return "prometheus"
}

function queryPort(ports: { name?: string; port: number; appProtocol?: string }[]): { port: string; scheme: "http" | "https" } | undefined {
  const pick = (p: (typeof ports)[number]) => ({ port: p.name || String(p.port), scheme: (p.name?.includes("https") || p.appProtocol === "https" ? "https" : "http") as "http" | "https" })
  for (const want of QUERY_PORT_NAMES) {
    const p = ports.find((x) => x.name === want)
    if (p) return pick(p)
  }
  const p = ports.find((x) => x.port === 9090 || x.port === 10902)
  return p && pick(p)
}

/** The Services of a cluster that look like they answer the Prometheus HTTP API, unverified. */
export function metricsCandidates(services: K8sObject[]): ServiceCandidate[] {
  const found: Found[] = []
  for (const svc of services) {
    const kind = kindOf(svc)
    const port = kind && queryPort(svc.spec?.ports ?? [])
    if (!kind || !port) continue
    found.push({ kind, service: { namespace: svc.metadata.namespace ?? "", name: svc.metadata.name, ...port }, headless: svc.spec?.clusterIP === "None" })
  }
  return found
    .filter((c) => !c.headless || !found.some((o) => !o.headless && o.kind === c.kind && o.service.namespace === c.service.namespace))
    .sort((a, b) => Number(a.kind !== "thanos") - Number(b.kind !== "thanos") || a.service.namespace.localeCompare(b.service.namespace) || a.service.name.localeCompare(b.service.name))
    .map(({ headless: _h, ...c }) => c)
}

/** OpenShift's own monitoring: the querier its Route reaches. */
export const OPENSHIFT_MONITORING = "openshift-monitoring"
export const OPENSHIFT_QUERIER = "thanos-querier"

/**
 * Whether these are an OpenShift cluster's: its querier's Service is among
 * them. Then the backend offers the Route in place of every Service of
 * `openshift-monitoring` (none answers through the service proxy).
 */
export const isOpenShiftMonitoring = (found: ServiceCandidate[]) => found.some((c) => c.service.namespace === OPENSHIFT_MONITORING && c.service.name === OPENSHIFT_QUERIER)
