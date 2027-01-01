// The OpenTelemetry Operator on prod-eu and staging: a gateway other collectors
// and the applications send to, an agent on every node, a statefulset that
// scrapes, a sidecar beside payments, and the Instrumentation storefront's API
// asks for its Node.js agent by. On staging the agents send traces to a Tempo
// nobody installed, and one collector names an exporter its image doesn't have.
//
// The operator's part is one function, `madeFor`: what it makes of a
// collector, which the seed and the fake server's reconciler both apply.

import type { K8sObject } from "../../types"
import { initContainerStatuses, isPodReady, makePod, makeReplicaSet, makeService, makeWorkload, meta, ownerRef, podStateForReplica, templateHash, workloadStatus, type BuildCtx } from "../objects"
import { DAY, HOUR, rng, type Rng } from "../rand"
import { crd } from "./crds"
import type { ClusterSeed } from "./fleet"

const GROUP = "opentelemetry.io"
export const OTEL_OPERATOR_NS = "opentelemetry-operator-system"
export const OTEL_NS = "observability"
const VERSION = "0.165.0"
const IMAGE = `ghcr.io/open-telemetry/opentelemetry-collector-releases/opentelemetry-collector-k8s:${VERSION}`
const NODEJS_AGENT = "opentelemetry-auto-instrumentation-nodejs"
const FAULT = "fake.kubernetic.com/fault"
const CONFIG_HASH = "opentelemetry-operator-config/sha256"

export const isOtel = (o: K8sObject) => o.apiVersion.startsWith(`${GROUP}/`)
export const isCollector = (o: K8sObject) => o.kind === "OpenTelemetryCollector" && isOtel(o)
export const hasOtel = (c: ClusterSeed) => c.namespaces.some((n) => n.name === OTEL_OPERATOR_NS)

const age = { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" }
export const OTEL_CRDS = [
  crd(GROUP, "v1beta1", "OpenTelemetryCollector", "opentelemetrycollectors", "Namespaced", {
    shortNames: ["otelcol", "otelcols"],
    columns: [
      { name: "Mode", type: "string", jsonPath: ".spec.mode" },
      { name: "Version", type: "string", jsonPath: ".status.version" },
      { name: "Ready", type: "string", jsonPath: ".status.scale.statusReplicas" },
      age,
      { name: "Image", type: "string", jsonPath: ".status.image" },
      { name: "Management", type: "string", jsonPath: ".spec.managementState" },
    ],
  }),
  crd(GROUP, "v1alpha1", "Instrumentation", "instrumentations", "Namespaced", {
    shortNames: ["otelinst", "otelinsts"],
    columns: [
      age,
      { name: "Endpoint", type: "string", jsonPath: ".spec.exporter.endpoint" },
      { name: "Sampler", type: "string", jsonPath: ".spec.sampler.type" },
      { name: "Sampler Arg", type: "string", jsonPath: ".spec.sampler.argument" },
    ],
  }),
  crd(GROUP, "v1alpha1", "TargetAllocator", "targetallocators", "Namespaced", {
    columns: [age, { name: "Image", type: "string", jsonPath: ".status.image" }, { name: "Management", type: "string", jsonPath: ".spec.managementState" }],
  }),
  crd(GROUP, "v1alpha1", "OpAMPBridge", "opampbridges", "Namespaced", {
    columns: [age, { name: "Version", type: "string", jsonPath: ".status.version" }, { name: "Endpoint", type: "string", jsonPath: ".spec.endpoint" }],
  }),
]

// ---------------------------------------------------------------- the collector

type Pipeline = { receivers?: string[]; processors?: string[]; exporters?: string[] }
type Component = Record<string, unknown> & { endpoint?: string; protocols?: Record<string, { endpoint?: string } | null> }
interface Config {
  receivers?: Record<string, Component | null>
  processors?: Record<string, unknown>
  exporters?: Record<string, Component | null>
  service?: { pipelines?: Record<string, Pipeline> }
}
const configOf = (cr: K8sObject): Config => cr.spec?.config ?? {}
export const pipelinesOf = (cr: K8sObject) => Object.entries(configOf(cr).service?.pipelines ?? {})

/** What the image has, of what configurations usually name. */
const COMPONENTS = {
  receivers: ["otlp", "hostmetrics", "kubeletstats", "k8s_cluster", "k8sobjects", "k8s_events", "filelog", "prometheus", "jaeger", "zipkin", "journald", "receiver_creator", "httpcheck"],
  processors: ["batch", "memory_limiter", "k8sattributes", "resourcedetection", "resource", "attributes", "filter", "transform", "tail_sampling", "probabilistic_sampler", "cumulativetodelta", "groupbyattrs"],
  exporters: ["otlp", "otlphttp", "debug", "file", "nop", "loadbalancing", "prometheus", "prometheusremotewrite"],
}

/** Why the collector doesn't start with its configuration, as it writes it, if it doesn't. The operator takes it all the same. */
export function configError(cr: K8sObject): string | undefined {
  const config = configOf(cr)
  for (const what of ["receivers", "processors", "exporters"] as const) {
    for (const id of Object.keys(config[what] ?? {})) {
      const type = id.split("/")[0]
      if (!COMPONENTS[what].includes(type)) return `Error: failed to get config: cannot unmarshal the configuration: decoding failed due to the following error(s):\n\n'${what}' unknown type: "${type}" for id: "${id}" (valid values: [${COMPONENTS[what].join(" ")}])`
    }
  }
  const pipelines = pipelinesOf(cr)
  if (!pipelines.length) return "Error: invalid configuration: service::pipelines: service must have at least one pipeline"
  for (const [name, p] of pipelines) {
    for (const what of ["receivers", "processors", "exporters"] as const) {
      if (what !== "processors" && !p?.[what]?.length) return `Error: invalid configuration: service::pipelines::${name}: must have at least one ${what.slice(0, -1)}`
      for (const id of p?.[what] ?? []) if (!(id in (config[what] ?? {}))) return `Error: invalid configuration: service::pipelines::${name}: references ${what.slice(0, -1)} "${id}" which is not configured`
    }
  }
}

/** The ports its receivers listen on, which its Services open. */
function portsOf(cr: K8sObject): { name: string; port: number }[] {
  return Object.entries(configOf(cr).receivers ?? {}).flatMap(([id, r]) =>
    Object.entries(r?.protocols ?? {}).flatMap(([protocol, p]) => {
      const port = Number(p?.endpoint?.split(":").pop())
      return port ? [{ name: `${id.replace("/", "-")}-${protocol}`, port }] : []
    }),
  )
}

/** What the operator's webhook fills in. */
export function defaultCollector(cr: K8sObject) {
  const spec = (cr.spec ??= {})
  spec.mode ??= "deployment"
  spec.replicas ??= 1
  spec.managementState ??= "managed"
  spec.upgradeStrategy ??= "automatic"
  for (const r of Object.values(configOf(cr).receivers ?? {})) {
    for (const [protocol, port] of [["grpc", 4317], ["http", 4318]] as const) {
      if (r?.protocols && protocol in r.protocols) r.protocols[protocol] = { endpoint: `0.0.0.0:${port}`, ...r.protocols[protocol] }
    }
  }
}

const labelsOf = (cr: K8sObject, component = "collector"): Record<string, string> => ({
  "app.kubernetes.io/component": `opentelemetry-${component}`,
  "app.kubernetes.io/instance": `${cr.metadata.namespace}.${cr.metadata.name}`,
  "app.kubernetes.io/managed-by": "opentelemetry-operator",
  "app.kubernetes.io/name": `${cr.metadata.name}-${component}`,
  "app.kubernetes.io/part-of": "opentelemetry",
})

const KINDS: Record<string, "Deployment" | "DaemonSet" | "StatefulSet"> = { deployment: "Deployment", daemonset: "DaemonSet", statefulset: "StatefulSet" }
export const isWorkloadOf = (cr: K8sObject, o: K8sObject) => Object.values(KINDS).includes(o.kind as "Deployment") && !!o.metadata.ownerReferences?.some((r) => r.uid === cr.metadata.uid)

/** Everything the operator makes for a collector, each owned by it; a sidecar's pods are the applications'. */
export function madeFor(ctx: BuildCtx, cr: K8sObject, ageMs: number): K8sObject[] {
  const { name, namespace } = cr.metadata
  const ns = namespace!
  const kind = KINDS[cr.spec.mode]
  const owned = { ownerReferences: [ownerRef(cr)] }
  const hash = templateHash(cr.spec.config)
  const out: K8sObject[] = []
  const own = (o: K8sObject, labels = labelsOf(cr)) => {
    o.metadata = { ...o.metadata, labels: { ...labels, ...o.metadata.labels }, ...owned }
    out.push(o)
    return o
  }
  const workload = (of: string, kindOf: "Deployment" | "DaemonSet" | "StatefulSet", image: string, labels: Record<string, string>, container: string) => {
    const { requests, limits } = cr.spec.resources ?? {}
    const w = makeWorkload(ctx, ns, { name: of, kind: kindOf, image, replicas: Number(cr.spec.replicas ?? 1), cpu: requests?.cpu, memory: limits?.memory ?? requests?.memory }, "platform", ageMs)
    w.metadata.labels = {}
    w.spec.selector = { matchLabels: labels }
    w.spec.template.metadata = { labels: { ...labels }, annotations: { [CONFIG_HASH]: hash } }
    w.spec.template.spec.containers[0].name = container
    return w
  }
  if (kind) {
    const w = workload(`${name}-collector`, kind, cr.spec.image ?? IMAGE, labelsOf(cr), "otc-container")
    if (configError(cr)) w.metadata.annotations = { ...w.metadata.annotations, [FAULT]: "CrashLoopBackOff:1" }
    own(w)
    own({ apiVersion: "v1", kind: "ConfigMap", metadata: meta(ctx, `${name}-collector-${hash.slice(0, 8)}`, ns, ageMs), data: { "collector.yaml": JSON.stringify(cr.spec.config, null, 2) } })
    own({ apiVersion: "v1", kind: "ServiceAccount", metadata: meta(ctx, `${name}-collector`, ns, ageMs) })
    const service = (suffix: string, ports: { name: string; port: number }[]) => {
      if (!ports.length) return
      const svc = makeService(ctx, ns, `${name}-collector${suffix}`, ports[0].port, {}, ageMs)
      svc.spec.selector = labelsOf(cr)
      svc.spec.ports = ports.map((p) => ({ ...p, targetPort: p.port, protocol: "TCP" }))
      if (suffix === "-headless") svc.spec.clusterIP = "None"
      own(svc)
    }
    service("", portsOf(cr))
    service("-headless", portsOf(cr))
    service("-monitoring", [{ name: "monitoring", port: 8888 }])
    const metrics = cr.spec.observability?.metrics
    if (metrics?.enableMetrics) {
      own({
        apiVersion: "monitoring.coreos.com/v1",
        kind: "ServiceMonitor",
        metadata: meta(ctx, `${name}-monitoring-collector`, ns, ageMs, { labels: { ...metrics.extraLabels } }),
        spec: { selector: { matchLabels: labelsOf(cr) }, namespaceSelector: { matchNames: [ns] }, endpoints: [{ port: "monitoring" }] },
      })
    }
    const scaler = cr.spec.autoscaler
    if (scaler) {
      own({
        apiVersion: "autoscaling/v2",
        kind: "HorizontalPodAutoscaler",
        metadata: meta(ctx, `${name}-collector`, ns, ageMs),
        spec: {
          scaleTargetRef: { apiVersion: cr.apiVersion, kind: cr.kind, name },
          minReplicas: scaler.minReplicas ?? 1,
          maxReplicas: scaler.maxReplicas,
          metrics: [{ type: "Resource", resource: { name: "cpu", target: { type: "Utilization", averageUtilization: scaler.targetCPUUtilization ?? 90 } } }],
        },
        status: { currentReplicas: cr.spec.replicas, desiredReplicas: cr.spec.replicas, currentMetrics: [{ type: "Resource", resource: { name: "cpu", current: { averageUtilization: 41 } } }] },
      })
    }
  }
  return out
}

/** What the operator says of it: applied, whatever its pods do, and how many of those are ready. One it doesn't manage keeps what it last said. */
export function collectorStatus(cr: K8sObject, pods: K8sObject[]) {
  const base = {
    conditions: [{ type: "Ready", status: "True", reason: "Reconciled", message: "Successfully reconciled", observedGeneration: cr.metadata.generation, lastTransitionTime: cr.metadata.creationTimestamp }],
    observedGeneration: cr.metadata.generation,
    version: VERSION,
  }
  if (!KINDS[cr.spec.mode]) return base
  return {
    ...base,
    image: cr.spec.image ?? IMAGE,
    scale: {
      replicas: pods.length,
      selector: Object.entries(labelsOf(cr)).map(([k, v]) => `${k}=${v}`).join(","),
      statusReplicas: `${pods.filter(isPodReady).length}/${pods.length}`,
    },
  }
}

// ---------------------------------------------------------------- injection

/** Its webhook, on a pod being created: the sidecar and the agent its annotations ask for, where its namespace has them. */
export function injectOtel(pod: K8sObject, objs: K8sObject[]) {
  const here = objs.filter((o) => isOtel(o) && o.metadata.namespace === pod.metadata.namespace)
  const asked = (what: string) => pod.metadata.annotations?.[what]
  const init: Record<string, unknown>[] = []
  const sidecar = asked("sidecar.opentelemetry.io/inject") === "true" ? here.find((o) => isCollector(o) && o.spec.mode === "sidecar") : undefined
  if (sidecar) {
    init.push({ name: "otc-container", image: IMAGE, restartPolicy: "Always", resources: sidecar.spec.resources ?? {} })
    pod.metadata.labels = { ...pod.metadata.labels, "sidecar.opentelemetry.io/injected": `${sidecar.metadata.namespace}.${sidecar.metadata.name}` }
  }
  const instrumentation = asked("instrumentation.opentelemetry.io/inject-nodejs") === "true" ? here.find((o) => o.kind === "Instrumentation") : undefined
  if (instrumentation) {
    init.push({ name: NODEJS_AGENT, image: instrumentation.spec.nodejs?.image, command: ["cp", "-r", "/autoinstrumentation/.", "/otel-auto-instrumentation-nodejs"] })
    pod.spec.volumes = [...(pod.spec.volumes ?? []), { name: NODEJS_AGENT, emptyDir: { sizeLimit: "200Mi" } }]
  }
  if (!init.length) return
  pod.spec.initContainers = [...(pod.spec.initContainers ?? []), ...init]
  if (pod.status?.startTime) pod.status.initContainerStatuses = initContainerStatuses(pod)
}

const AGENTS = "ghcr.io/open-telemetry/opentelemetry-operator/autoinstrumentation-"
/** The operator fills in every language's image. */
export function defaultInstrumentation(o: K8sObject) {
  const images: Record<string, string> = {
    java: `${AGENTS}java:2.34.0`,
    nodejs: `${AGENTS}nodejs:0.83.1-2`,
    python: `${AGENTS}python:0.66b3`,
    dotnet: `${AGENTS}dotnet:1.20.0`,
    go: "ghcr.io/open-telemetry/opentelemetry-go-instrumentation/autoinstrumentation-go:v0.24.0",
    apacheHttpd: `${AGENTS}apache-httpd:1.0.4`,
    nginx: `${AGENTS}apache-httpd:1.0.4`,
  }
  o.spec ??= {}
  for (const [language, image] of Object.entries(images)) o.spec[language] = { image, ...o.spec[language] }
}

// ---------------------------------------------------------------- the seed

const OTLP = { otlp: { protocols: { grpc: { endpoint: "0.0.0.0:4317" }, http: { endpoint: "0.0.0.0:4318" } } } }
const LIMITER = { memory_limiter: { check_interval: "1s", limit_percentage: 75, spike_limit_percentage: 25 } }
const METRICS = { metrics: { enableMetrics: true, extraLabels: { release: "prometheus" } } }
const GATEWAY = `gateway-collector.${OTEL_NS}:4317`

export function otelObjects(c: ClusterSeed, clusterCtx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasOtel(c)) return []
  const ctx: BuildCtx = { ...clusterCtx, r: rng(`${c.name}/opentelemetry`) }
  const r = ctx.r
  const production = c.spec.environment === "production"
  const has = (ns: string) => objs.some((o) => o.kind === "Namespace" && o.metadata.name === ns)
  const collector = (name: string, ns: string, ageMs: number, spec: Record<string, unknown>): K8sObject => {
    const cr: K8sObject = { apiVersion: `${GROUP}/v1beta1`, kind: "OpenTelemetryCollector", metadata: meta(ctx, name, ns, ageMs), spec }
    defaultCollector(cr)
    return cr
  }
  const both = { receivers: ["otlp"], processors: ["memory_limiter", "batch"], exporters: ["otlphttp/backend"] }
  const collectors = [
    collector("gateway", OTEL_NS, 60 * DAY, {
      mode: "deployment",
      replicas: production ? 3 : 2,
      ...(production ? { autoscaler: { minReplicas: 2, maxReplicas: 8, targetCPUUtilization: 70 } } : {}),
      observability: METRICS,
      resources: { requests: { cpu: "500m", memory: "1Gi" }, limits: { memory: "1Gi" } },
      config: {
        receivers: OTLP,
        processors: { ...LIMITER, batch: {} },
        exporters: { "otlphttp/backend": { endpoint: "https://otlp.acme.io", headers: { authorization: "Bearer ${env:OTLP_TOKEN}" } } },
        service: { pipelines: { traces: both, metrics: both, logs: both } },
      },
    }),
    collector("node-agent", OTEL_NS, 58 * DAY, {
      mode: "daemonset",
      observability: METRICS,
      resources: { requests: { cpu: "100m", memory: "256Mi" }, limits: { memory: "256Mi" } },
      config: {
        receivers: { ...OTLP, hostmetrics: { collection_interval: "30s", scrapers: { cpu: {}, memory: {}, filesystem: {} } }, filelog: { include: ["/var/log/pods/*/*/*.log"] } },
        processors: { ...LIMITER, k8sattributes: {}, batch: {} },
        exporters: { "otlp/gateway": { endpoint: GATEWAY, tls: { insecure: true } }, ...(production ? {} : { "otlp/tempo": { endpoint: `tempo.${OTEL_NS}:4317`, tls: { insecure: true } } }) },
        service: {
          pipelines: {
            traces: { receivers: ["otlp"], processors: ["memory_limiter", "k8sattributes", "batch"], exporters: [production ? "otlp/gateway" : "otlp/tempo"] },
            metrics: { receivers: ["hostmetrics"], processors: ["memory_limiter", "batch"], exporters: ["otlp/gateway"] },
            logs: { receivers: ["filelog"], processors: ["memory_limiter", "k8sattributes", "batch"], exporters: ["otlp/gateway"] },
          },
        },
      },
    }),
    ...(production
      ? [
          collector("scraper", OTEL_NS, 40 * DAY, {
            mode: "statefulset",
            replicas: 2,
            observability: METRICS,
            resources: { requests: { cpu: "250m", memory: "512Mi" }, limits: { memory: "512Mi" } },
            config: {
              receivers: { prometheus: { config: { scrape_configs: [{ job_name: "payment-providers", scrape_interval: "30s", static_configs: [{ targets: ["exporter.payments:9100"] }] }] } } },
              processors: { batch: {} },
              exporters: { "otlp/gateway": { endpoint: GATEWAY, tls: { insecure: true } } },
              service: { pipelines: { metrics: { receivers: ["prometheus"], processors: ["batch"], exporters: ["otlp/gateway"] } } },
            },
          }),
        ]
      : [
          collector("logs-to-kafka", OTEL_NS, 3 * HOUR, {
            mode: "deployment",
            observability: METRICS,
            config: {
              receivers: OTLP,
              processors: { batch: {} },
              exporters: { kafka: { brokers: ["kafka.streaming:9092"], logs: { topic: "logs" } } },
              service: { pipelines: { logs: { receivers: ["otlp"], processors: ["batch"], exporters: ["kafka"] } } },
            },
          }),
        ]),
    ...(has("payments")
      ? [
          collector("sidecar", "payments", 50 * DAY, {
            mode: "sidecar",
            config: {
              receivers: OTLP,
              processors: { batch: {} },
              exporters: { "otlp/gateway": { endpoint: GATEWAY, tls: { insecure: true } } },
              service: { pipelines: { traces: { receivers: ["otlp"], processors: ["batch"], exporters: ["otlp/gateway"] } } },
            },
          }),
        ]
      : []),
  ]
  const out: K8sObject[] = [...collectors]
  for (const cr of collectors) {
    const ageMs = Date.now() - Date.parse(cr.metadata.creationTimestamp!)
    const made = madeFor(ctx, cr, ageMs)
    out.push(...made)
    const w = made.find((o) => isWorkloadOf(cr, o))
    const pods = w ? podsFor(ctx, w, Math.min(ageMs, r.int(20, 90) * HOUR), out) : []
    if (w) workloadStatus(w, pods)
    cr.status = collectorStatus(cr, pods)
  }
  if (has("storefront")) {
    const instrumentation: K8sObject = {
      apiVersion: `${GROUP}/v1alpha1`,
      kind: "Instrumentation",
      metadata: meta(ctx, "default", "storefront", 45 * DAY),
      spec: {
        exporter: { endpoint: `http://gateway-collector.${OTEL_NS}:4318` },
        propagators: ["tracecontext", "baggage"],
        sampler: { type: "parentbased_traceidratio", argument: production ? "0.1" : "1" },
        resource: { resourceAttributes: { "deployment.environment": c.spec.environment } },
      },
    }
    defaultInstrumentation(instrumentation)
    out.push(instrumentation)
  }
  for (const p of objs) if (p.kind === "Pod") injectOtel(p, out)
  return out
}

/** A workload's pods, and a Deployment's ReplicaSet, added to `out`. */
function podsFor(ctx: BuildCtx, w: K8sObject, ageMs: number, out: K8sObject[]): K8sObject[] {
  const fault = w.metadata.annotations?.[FAULT]
  const pod = (owner: K8sObject, name: string, i: number, of: number) => makePod(ctx, owner, owner.spec.template, name, podStateForReplica(fault, i, of), ageMs)
  let pods: K8sObject[]
  if (w.kind === "Deployment") {
    const rs = makeReplicaSet(ctx, w, templateHash(w.spec.template), w.spec.replicas, ageMs)
    w.metadata.annotations = { ...w.metadata.annotations, "deployment.kubernetes.io/revision": "1" }
    pods = Array.from({ length: w.spec.replicas }, (_, i) => pod(rs, `${rs.metadata.name}-${ctx.r.hash(5)}`, i, w.spec.replicas))
    workloadStatus(rs, pods)
    out.push(rs)
  } else if (w.kind === "StatefulSet") {
    pods = Array.from({ length: w.spec.replicas }, (_, i) => pod(w, `${w.metadata.name}-${i}`, i, w.spec.replicas))
  } else {
    pods = ctx.nodes.map((node, i) => {
      const p = pod(w, `${w.metadata.name}-${ctx.r.hash(5)}`, i, ctx.nodes.length)
      p.spec.nodeName = node
      return p
    })
  }
  out.push(...pods)
  return pods
}

// ---------------------------------------------------------------- what flows

const SIGNALS = { spans: "traces", metric_points: "metrics", log_records: "logs" } as const
export type Signal = keyof typeof SIGNALS
const BASE: Record<Signal, number> = { spans: 420, metric_points: 900, log_records: 260 }

/** Whether an address is there: one of a Service's, in a namespace of the cluster, needs the Service. */
function reachable(endpoint: string | undefined, objs: K8sObject[]): boolean {
  if (!endpoint) return true
  const [name, ns] = endpoint.replace(/^https?:\/\//, "").replace(/[:/].*$/, "").split(".")
  if (!ns || !objs.some((o) => o.kind === "Namespace" && o.metadata.name === ns)) return true
  return objs.some((o) => o.kind === "Service" && o.apiVersion === "v1" && o.metadata.name === name && o.metadata.namespace === ns)
}

export interface Flow {
  component: string
  /** A second, on average. */
  rate: number
  /** Of an exporter: whether what it sends to is there. */
  delivered: boolean
}

/** What each of a collector's receivers, or exporters, passes of a signal while its pods run. */
export function flowsOf(cr: K8sObject, side: "receivers" | "exporters", signal: Signal, objs: K8sObject[]): Flow[] {
  const flows = new Map<string, Flow>()
  for (const [name, p] of pipelinesOf(cr)) {
    if (name.split("/")[0] !== SIGNALS[signal]) continue
    const received = (p.receivers?.length ?? 0) * BASE[signal] * (cr.metadata.name === "gateway" ? 3 : 1)
    for (const id of p[side] ?? []) {
      const rate = side === "receivers" ? received / p.receivers!.length : received
      flows.set(id, { component: id, rate: (flows.get(id)?.rate ?? 0) + rate, delivered: side === "receivers" || reachable(configOf(cr).exporters?.[id]?.endpoint, objs) })
    }
  }
  return [...flows.values()]
}

// ---------------------------------------------------------------- logs

const collectorOf = (pod: K8sObject, objs: K8sObject[]) => objs.find((o) => isCollector(o) && `${o.metadata.namespace}.${o.metadata.name}` === pod.metadata.labels?.["app.kubernetes.io/instance"])

/** What a collector that won't start writes: why, once. */
export function collectorCrashLines(pod: K8sObject, objs: K8sObject[], at: string): string[] | undefined {
  const cr = collectorOf(pod, objs)
  const why = cr && configError(cr)
  return why ? [`${at} ${why}`, `${at.slice(0, 19).replace("T", " ")} collector server run finished with error: ${why.split("\n").pop()}`] : undefined
}

export const isCollectorImage = (image: string) => image.includes("opentelemetry-collector")

export function collectorLogLine(pod: K8sObject, objs: K8sObject[], r: Rng, at: string): string {
  const resource = `"resource": {"service.instance.id": "${pod.metadata.uid}", "service.name": "otelcol-k8s", "service.version": "${VERSION}"}`
  const line = (level: string, message: string, more: string) => `${at}\t${level}\t${message}\t{${resource}, ${more}}`
  const cr = collectorOf(pod, objs)
  const lost = cr && Object.entries(configOf(cr).exporters ?? {}).find(([, e]) => e?.endpoint?.startsWith("tempo."))
  if (lost && r.next() < 0.6) {
    const about = `"otelcol.component.id": "${lost[0]}", "otelcol.component.kind": "exporter", "otelcol.signal": "traces"`
    const error = `rpc error: code = Unavailable desc = name resolver error: produced zero addresses`
    return r.next() < 0.7
      ? line("info", "Exporting failed. Will retry the request after interval.", `${about}, "error": "${error}", "interval": "${r.int(3, 28)}.${r.int(100, 999)}s"`)
      : line("error", "Exporting failed. Dropping data.", `${about}, "error": "no more retries left: ${error}", "dropped_items": ${r.int(200, 8000)}`)
  }
  return r.next() < 0.2
    ? line("warn", "Memory usage is above soft limit. Refusing data.", `"otelcol.component.id": "memory_limiter", "otelcol.component.kind": "processor", "cur_mem_mib": ${r.int(500, 760)}`)
    : line("info", r.pick(["Everything is ready. Begin running and processing data.", "Memory usage after GC.", "Starting GRPC server", "Starting HTTP server"]), `"otelcol.component.kind": "receiver"`)
}
