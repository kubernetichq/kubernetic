// KEDA in production and on staging, scaling the teams' workloads on what
// they work through rather than on CPU: queues, request rates, a schedule. It
// writes an HPA per ScaledObject and starts Jobs per ScaledJob, as the real
// one does. A few things are off so the UI has something to show: prod-eu's
// search-api can't read its metric and runs its fallback's replicas, someone
// paused prod-us' storefront while its nodes are full, staging's payments
// worker authenticates with a Secret that lacks the key and a ScaledObject
// there names a Deployment nobody created. Staging also tries the HTTP
// add-on: a preview scaled to zero until someone opens it, and the search
// docs behind an InterceptorRoute.

import { parseApiVersion } from "@/lib/k8s"
import type { K8sObject } from "../../types"
import { makeEvent, makePod, makeReplicaSet, makeService, makeWorkload, meta, ownerRef, templateHash, workloadLabels, workloadStatus, type BuildCtx, type WorkloadSeed } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import { shortName, type ClusterSeed } from "./fleet"

export const KEDA_NS = "keda"
const VERSION = "2.21.2"
const API = "keda.sh/v1alpha1"

const groupOf = (o: K8sObject) => parseApiVersion(o.apiVersion).group
export const isKeda = (o: K8sObject) => groupOf(o) === "keda.sh"
export const isKedaEventing = (o: K8sObject) => groupOf(o) === "eventing.keda.sh"
export const isKedaHttp = (o: K8sObject) => groupOf(o) === "http.keda.sh"

export const hasKeda = (c: ClusterSeed) => c.namespaces.some((n) => n.name === KEDA_NS)
/** The HTTP add-on is a chart of its own, which only some clusters run. */
export const hasKedaHttp = (c: ClusterSeed) => c.namespaces.some((n) => n.name === KEDA_NS && n.workloads.some((w) => w.name === HTTP_INTERCEPTOR))

const HTTP_INTERCEPTOR = "keda-add-ons-http-interceptor"
const HTTP_SCALER = `keda-add-ons-http-external-scaler.${KEDA_NS}:9090`

export const PAUSED_ANNOTATION = "autoscaling.keda.sh/paused"
export const PAUSED_REPLICAS_ANNOTATION = "autoscaling.keda.sh/paused-replicas"
/** The fake's own: when the object was paused, since KEDA's conditions carry no time. */
export const PAUSED_SINCE = "fake.kubernetic.com/paused-since"

// ------------------------------------------------------------------ triggers

export interface Trigger {
  type: string
  name?: string
  metadata: Record<string, string>
  metricType?: string
  authenticationRef?: { name: string; kind?: string }
}

export const triggersOf = (o: K8sObject): Trigger[] => (Array.isArray(o.spec?.triggers) ? o.spec.triggers : [])

/** The external metric KEDA serves a trigger as (`s0-rabbitmq-orders`), or undefined for CPU and memory, which the HPA reads itself. */
export function metricName(t: Trigger, index: number): string | undefined {
  if (t.type === "cpu" || t.type === "memory") return undefined
  const m = t.metadata ?? {}
  const clean = (s: string | undefined) => (s ? `-${s.replace(/[/.:%_ *]/g, "-")}` : "")
  const own: Record<string, string> = {
    rabbitmq: `rabbitmq${clean(m.queueName)}`,
    "aws-sqs-queue": `aws-sqs${clean(m.queueURL?.split("/").pop())}`,
    "gcp-pubsub": `gcp-ps${clean(m.subscriptionName)}`,
    kafka: `kafka${clean(m.topic)}`,
    redis: `redis${clean(m.listName)}`,
    cron: `cron${clean(m.timezone)}${clean(m.start?.replace(/\*/g, "x"))}${clean(m.end?.replace(/\*/g, "x"))}`,
    "external-push": `http${clean(m.httpScaledObject ?? m.interceptorRoute)}`,
  }
  return `s${index}-${own[t.type] ?? t.type}`
}

const THRESHOLDS = ["threshold", "value", "queueLength", "lagThreshold", "listLength", "messageCount", "targetQueryValue", "targetValue", "desiredReplicas"]
/** What one replica is asked to take of the trigger's metric. */
export function thresholdOf(t: Trigger): number {
  if (t.type === "cron") return 1
  for (const k of THRESHOLDS) {
    const v = Number(t.metadata?.[k])
    if (v > 0) return v
  }
  return t.type === "external-push" ? 100 : 5
}

const typesOf = (triggers: Trigger[]) => ({
  triggersTypes: [...new Set(triggers.map((t) => t.type))].join(","),
  authenticationsTypes: [...new Set(triggers.flatMap((t) => (t.authenticationRef ? [t.authenticationRef.name] : [])))].join(","),
})

// ------------------------------------------------------------------ load

/**
 * How busy a trigger is at `t` (seconds), in replicas' worth of its
 * threshold, around `now` replicas: up in the day, down at night, uneven from
 * one minute to the next. What Prometheus charts and what an HPA reports are
 * both read from it, so they agree.
 */
export function loadAt(key: string, now: number, t: number): number {
  const shape = (at: number) => {
    const day = Math.sin(((at % 86400) / 86400) * 2 * Math.PI - Math.PI / 2)
    const minute = Math.floor(at / 300)
    const f = (at % 300) / 300
    const n = (i: number) => rng(`${key}/${i}`).next()
    return 1 + 0.35 * day + 0.35 * (n(minute) * (1 - f) + n(minute + 1) * f - 0.5)
  }
  return Math.max(0, ((now - 0.3) * shape(t)) / shape(Date.now() / 1000))
}

/** A burst of work now and then, for what is idle at the moment: a few replicas' worth in some hours, none since `until` (seconds). */
export function burstAt(key: string, until: number, t: number): number {
  const hour = Math.floor(t / 3600)
  const r = rng(`${key}/${hour}`)
  if (t > until || r.next() > 0.3) return 0
  const into = (t % 3600) / 3600
  return into < 0.6 ? r.int(1, 3) * (0.5 + 0.5 * Math.sin(into * 5)) : 0
}

/** Whether a cron trigger's window is open at `t` (seconds), as far as its hours say. */
function cronOpen(t: Trigger, at: number): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: t.metadata.timezone || "UTC" }).format(at * 1000))
  const [from, to] = [t.metadata.start, t.metadata.end].map((s) => Number(s?.split(" ")[1]) || 0)
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to
}

/** The replicas a trigger asks for at `at` (seconds), unrounded, of something that runs `now`. KEDA's schedule asks for its count while its window is open, and for one outside it. */
export function demandAt(t: Trigger, key: string, now: number, at: number): number {
  return t.type === "cron" ? (cronOpen(t, at) ? Number(t.metadata.desiredReplicas) || 1 : 1) : loadAt(key, now, at)
}

export const pausedCount = (o: K8sObject): number | undefined => {
  const v = o.metadata.annotations?.[PAUSED_REPLICAS_ANNOTATION]
  return v === undefined ? undefined : Number(v)
}
export const isKedaPaused = (o: K8sObject) => pausedCount(o) !== undefined || o.metadata.annotations?.[PAUSED_ANNOTATION]?.toLowerCase() === "true"
const oneWayPaused = (o: K8sObject) => ["scale-in", "scale-out"].some((w) => o.metadata.annotations?.[`${PAUSED_ANNOTATION}-${w}`]?.toLowerCase() === "true")

// ------------------------------------------------------------------ status

/** What KEDA finds of a ScaledObject or ScaledJob: `error` when no trigger can be read, `invalid` when it can't be scaled at all. */
export type KedaState = "active" | "idle" | "paused" | "fallback" | "error" | "invalid"

const condition = (type: string, status: string, reason = "", message = "") => ({ type, status, ...(reason ? { reason } : {}), ...(message ? { message } : {}) })

/** Its conditions, as KEDA words them. None carries a time: KEDA's don't. */
export function kedaConditions(o: K8sObject, state: KedaState, why?: string) {
  const kind = o.kind
  const job = kind === "ScaledJob"
  const paused = state === "paused"
  const ready =
    state === "invalid"
      ? condition("Ready", "False", `${kind}CheckFailed`, why ?? `${kind} doesn't have correct scaleTargetRef specification`)
      : state === "error"
        ? condition("Ready", "False", "TriggerError", `Triggers defined in ${kind} are not working correctly`)
        : condition("Ready", "True", `${kind}Ready`, paused ? `${kind} is paused` : `${kind} is defined correctly and is ready for scaling`)
  const active =
    state === "active"
      ? condition("Active", "True", "ScalerActive", "Scaling is performed because triggers are active")
      : state === "invalid"
        ? condition("Active", "Unknown", "UnknownState", `${kind} check failed`)
        : condition("Active", "False", "ScalerNotActive", "Scaling is not performed because triggers are not active")
  return [
    ready,
    active,
    ...(job
      ? []
      : [state === "fallback" ? condition("Fallback", "True", "FallbackExists", "At least one trigger is falling back on this scaled object") : condition("Fallback", "False", "NoFallbackFound", "No fallbacks are active on this scaled object")]),
    paused || oneWayPaused(o) ? condition("Paused", "True", `${kind}Paused`, `${kind} is paused`) : condition("Paused", "False", `${kind}Unpaused`, job ? "ScaledJob is unpaused" : "pause annotation removed for ScaledObject"),
    ...(job || paused || state === "invalid" || state === "error"
      ? []
      : [state === "idle" ? condition("HPAActive", "True", "ScalingDisabled", "scaling is disabled since the replica count of the target is zero") : condition("HPAActive", "True", "HPAActive", "the HPA is active")]),
  ]
}

export const hpaNameOf = (so: K8sObject): string => so.spec?.advanced?.horizontalPodAutoscalerConfig?.name || `keda-hpa-${so.metadata.name}`

/** A ScaledObject's whole status. `target` is what it scales, when it exists; `lastActive`, how long ago a trigger last was. */
export function scaledObjectStatus(so: K8sObject, target: K8sObject | undefined, state: KedaState, opts: { lastActive?: string; failures?: number; why?: string } = {}) {
  const triggers = triggersOf(so)
  const ref = so.spec?.scaleTargetRef ?? {}
  const [group, version] = (ref.apiVersion ?? "apps/v1").split("/")
  const kind = ref.kind ?? "Deployment"
  const names = triggers.map(metricName)
  const external = names.filter((n): n is string => !!n)
  if (!target) return { conditions: kedaConditions(so, state, opts.why) }
  const count = pausedCount(so)
  return {
    scaleTargetKind: `${group}/${version}.${kind}`,
    scaleTargetGVKR: { group, version, kind, resource: `${kind.toLowerCase()}s` },
    originalReplicaCount: so.status?.originalReplicaCount ?? target.spec.replicas ?? 1,
    ...(external.length ? { externalMetricNames: external } : {}),
    ...(external.length < triggers.length ? { resourceMetricNames: triggers.filter((t) => t.type === "cpu" || t.type === "memory").map((t) => t.type) } : {}),
    ...(state === "paused" ? {} : { hpaName: hpaNameOf(so) }),
    ...(count !== undefined ? { pausedReplicaCount: count } : {}),
    ...(opts.lastActive ? { lastActiveTime: opts.lastActive } : {}),
    // Kept only where a fallback counts a trigger's failures.
    ...(so.spec?.fallback && external.length ? { health: Object.fromEntries(external.map((n) => [n, state === "fallback" ? { numberOfFailures: opts.failures ?? 3, status: "Failing" } : { numberOfFailures: 0, status: "Happy" }])) } : {}),
    ...(external.length ? { triggersActivity: Object.fromEntries(external.map((n) => [n, { isActive: state === "active" }])) } : {}),
    ...typesOf(triggers),
    conditions: kedaConditions(so, state, opts.why),
  }
}

export function scaledJobStatus(sj: K8sObject, state: KedaState, lastActive?: string) {
  return { ...(lastActive ? { lastActiveTime: lastActive } : {}), ...typesOf(triggersOf(sj)), conditions: kedaConditions(sj, state) }
}

// ------------------------------------------------------------------ what KEDA makes

/** The labels KEDA gives what it makes for `o`, over the object's own. */
const madeFor = (o: K8sObject, name: string) => ({
  "app.kubernetes.io/name": name.slice(0, 63),
  "app.kubernetes.io/version": VERSION,
  "app.kubernetes.io/part-of": o.metadata.name,
  "app.kubernetes.io/managed-by": "keda-operator",
  ...o.metadata.labels,
})

/** The HPA a ScaledObject is carried out by, reading its triggers through KEDA's metrics server. */
export function kedaHpa(ctx: BuildCtx, so: K8sObject, target: K8sObject, state: KedaState, ageMs: number): K8sObject {
  const name = hpaNameOf(so)
  const replicas = Number(target.spec.replicas ?? 1)
  const min = Math.max(1, Number(so.spec?.minReplicaCount ?? 0))
  const now = Date.now() / 1000
  const triggers = triggersOf(so)
  const of = (t: Trigger, i: number) => {
    const load = replicas ? demandAt(t, `${ctx.cluster}/${so.metadata.namespace}/${so.metadata.name}/${i}`, replicas, now) / replicas : 0
    const metric = metricName(t, i)
    if (!metric) {
      const target = Number(t.metadata.value) || 70
      return {
        spec: { type: "Resource", resource: { name: t.type, target: { type: "Utilization", averageUtilization: target } } },
        current: { type: "Resource", resource: { name: t.type, current: { averageUtilization: Math.round(target * load), averageValue: `${Math.round(250 * load * (target / 100))}m` } } },
      }
    }
    const each = thresholdOf(t)
    const id = { name: metric, selector: { matchLabels: { "scaledobject.keda.sh/name": so.metadata.name } } }
    return {
      spec: { type: "External", external: { metric: id, target: { type: "AverageValue", averageValue: String(each) } } },
      current: { type: "External", external: { metric: id, current: { averageValue: String(state === "fallback" ? each : Math.round(each * load * 1000) / 1000) } } },
    }
  }
  const metrics = triggers.map(of)
  const at = ago(ageMs)
  return {
    apiVersion: "autoscaling/v2",
    kind: "HorizontalPodAutoscaler",
    metadata: meta(ctx, name, so.metadata.namespace, ageMs, { labels: madeFor(so, name), ownerReferences: [ownerRef(so)] }),
    spec: {
      scaleTargetRef: { apiVersion: target.apiVersion, kind: target.kind, name: target.metadata.name },
      minReplicas: min,
      maxReplicas: Number(so.spec?.maxReplicaCount ?? 100),
      metrics: metrics.map((m) => m.spec),
      ...(so.spec?.advanced?.horizontalPodAutoscalerConfig?.behavior ? { behavior: so.spec.advanced.horizontalPodAutoscalerConfig.behavior } : {}),
    },
    status: {
      currentReplicas: replicas,
      desiredReplicas: replicas,
      ...(replicas ? { lastScaleTime: ago(Math.min(ageMs, ctx.r.int(4, 90) * MIN)), currentMetrics: metrics.map((m) => m.current) } : {}),
      conditions: [
        { type: "AbleToScale", status: "True", lastTransitionTime: at, reason: "ReadyForNewScale", message: "recommended size matches current size" },
        replicas
          ? { type: "ScalingActive", status: "True", lastTransitionTime: at, reason: "ValidMetricFound", message: "the HPA was able to successfully calculate a replica count from external metric" }
          : { type: "ScalingActive", status: "False", lastTransitionTime: at, reason: "ScalingDisabled", message: "scaling is disabled since the replica count of the target is zero" },
        replicas && replicas <= min
          ? { type: "ScalingLimited", status: "True", lastTransitionTime: at, reason: "TooFewReplicas", message: "the desired replica count is less than the minimum replica count" }
          : { type: "ScalingLimited", status: "False", lastTransitionTime: at, reason: "DesiredWithinRange", message: "the desired count is within the acceptable range" },
      ],
    },
  }
}

/** A Job as a ScaledJob starts one, named by a suffix, from its `jobTargetRef`. */
export function kedaJob(ctx: BuildCtx, sj: K8sObject, ageMs: number): K8sObject {
  const { template, ...spec } = structuredClone(sj.spec.jobTargetRef)
  const name = sj.metadata.name
  return {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: meta(ctx, `${name}-${ctx.r.hash(5)}`, sj.metadata.namespace, ageMs, {
      generateName: `${name}-`,
      labels: { ...madeFor(sj, name), "scaledjob.keda.sh/name": name },
      annotations: { "scaledjob.keda.sh/generation": String(sj.metadata.generation ?? 1) },
      ownerReferences: [ownerRef(sj)],
    }),
    spec: {
      parallelism: 1,
      completions: 1,
      backoffLimit: 6,
      ...spec,
      template: { ...template, metadata: { ...template.metadata, labels: { ...template.metadata?.labels, "scaledjob.keda.sh/name": name } } },
    },
    status: {},
  }
}

/** The ScaledObject the HTTP add-on keeps for an HTTPScaledObject: of its name, owned by it, scaled by the interceptor's count. */
export function httpScaledObjectChild(ctx: BuildCtx, hso: K8sObject, ageMs: number): K8sObject {
  const { apiVersion, kind, name } = hso.spec?.scaleTargetRef ?? {}
  return {
    apiVersion: API,
    kind: "ScaledObject",
    metadata: meta(ctx, hso.metadata.name, hso.metadata.namespace, ageMs, {
      labels: { ...hso.metadata.labels, "scaledobject.keda.sh/name": hso.metadata.name },
      ...(hso.metadata.annotations ? { annotations: { ...hso.metadata.annotations } } : {}),
      ownerReferences: [ownerRef(hso)],
    }),
    spec: {
      scaleTargetRef: { apiVersion, kind, name },
      pollingInterval: 15,
      cooldownPeriod: hso.spec?.scaledownPeriod ?? 300,
      minReplicaCount: hso.spec?.replicas?.min ?? 0,
      maxReplicaCount: hso.spec?.replicas?.max ?? 100,
      advanced: { restoreToOriginalReplicaCount: true },
      triggers: [{ type: "external-push", metadata: { scalerAddress: HTTP_SCALER, httpScaledObject: hso.metadata.name } }],
    },
  }
}

export function httpScaledObjectStatus(hso: K8sObject, at: string) {
  const ref = hso.spec?.scaleTargetRef ?? {}
  return {
    targetWorkload: `${ref.apiVersion ?? "apps/v1"}/${ref.kind ?? "Deployment"}/${ref.name}`,
    targetService: `${ref.service}:${ref.port ?? 0}`,
    conditions: [{ type: "Ready", status: "True", reason: "Reconciled", message: "ScaledObject created and configured", lastTransitionTime: at, observedGeneration: hso.metadata.generation ?? 1 }],
  }
}

export const interceptorRouteStatus = (route: K8sObject, at: string) => ({
  conditions: [{ type: "Ready", status: "True", reason: "Reconciled", message: "InterceptorRoute reconciled", lastTransitionTime: at, observedGeneration: route.metadata.generation ?? 1 }],
})

export const cloudEventSourceStatus = (ok: boolean) => ({
  conditions: [
    ok
      ? condition("Active", "True", "CloudEventSourceActive", "Is configured to send events to the configured destination")
      : condition("Active", "False", "CloudEventSourceFailed", "Failed to send events to the configured destination"),
  ],
})

/** Whether `obj` (a TriggerAuthentication, or a ClusterTriggerAuthentication) is what `ref` names. */
const names = (auth: K8sObject, t: Trigger) => t.authenticationRef?.name === auth.metadata.name && (t.authenticationRef.kind ?? "TriggerAuthentication") === auth.kind

/** Which ScaledObjects and ScaledJobs use a trigger authentication, as KEDA lists them in its status: by name, commas between. */
export function authStatus(auth: K8sObject, objs: K8sObject[]) {
  const users = (kind: string) =>
    objs
      .filter((o) => o.kind === kind && isKeda(o) && (auth.kind !== "TriggerAuthentication" || o.metadata.namespace === auth.metadata.namespace) && triggersOf(o).some((t) => names(auth, t)))
      .map((o) => o.metadata.name)
      .join(",")
  const scaledobjects = users("ScaledObject")
  const scaledjobs = users("ScaledJob")
  return { ...(scaledobjects ? { scaledobjects } : {}), ...(scaledjobs ? { scaledjobs } : {}) }
}

// ------------------------------------------------------------------ seeds

interface ScaledObjectSeed {
  name: string
  namespace: string
  spec: Record<string, unknown>
  state: KedaState
  annotations?: Record<string, string>
  /** How long ago a trigger was last active. */
  lastActive?: number
  failures?: number
  events?: { type: "Normal" | "Warning"; reason: string; message: string; ageMs: number; firstAgeMs?: number; count?: number }[]
}

interface ScaledJobSeed {
  name: string
  namespace: string
  image: string
  spec: Record<string, unknown>
  state: KedaState
  annotations?: Record<string, string>
  lastActive: number
  /** Its Jobs, the latest first: how long ago each started, and how long it ran (none while it runs). */
  jobs: { age: number; ran?: number; failed?: boolean }[]
}

interface Seeds {
  /** Workloads that exist for KEDA to scale, beside the fleet's own. */
  workloads: { namespace: string; seed: WorkloadSeed }[]
  scaledObjects: ScaledObjectSeed[]
  scaledJobs: ScaledJobSeed[]
  others: { apiVersion: string; kind: string; name: string; namespace?: string; spec: Record<string, unknown>; status?: Record<string, unknown> }[]
}

const deployment = (name: string) => ({ apiVersion: "apps/v1", kind: "Deployment", name })
const PROMETHEUS = "http://prometheus-k8s.monitoring.svc:9090"
const rps = (ns: string, app: string, threshold: string): Trigger => ({
  type: "prometheus",
  name: "requests",
  metadata: { serverAddress: PROMETHEUS, query: `sum(rate(http_requests_total{namespace="${ns}",app="${app}"}[2m]))`, threshold },
})
const rabbitmq = (queueName: string, value: string): Trigger => ({ type: "rabbitmq", metadata: { protocol: "amqp", queueName, mode: "QueueLength", value }, authenticationRef: { name: "payments-rabbitmq" } })
const renderJob = (image: string) => ({
  activeDeadlineSeconds: 1800,
  backoffLimit: 2,
  template: { metadata: { labels: { app: "invoice-render" } }, spec: { restartPolicy: "Never", containers: [{ name: "render", image, args: ["render-invoices", "--batch=50"], resources: { requests: { cpu: "500m", memory: "512Mi" }, limits: { memory: "1Gi" } } }] } },
})
const rabbitmqAuth = { apiVersion: API, kind: "TriggerAuthentication", name: "payments-rabbitmq", namespace: "payments", spec: { secretTargetRef: [{ parameter: "host", name: "rabbitmq-consumer", key: "host" }] } }
const gcpAuth = { apiVersion: API, kind: "ClusterTriggerAuthentication", name: "gcp-workload-identity", spec: { podIdentity: { provider: "gcp" } } }

function seedsOf(c: ClusterSeed): Seeds {
  switch (c.name) {
    case "prod-eu-west-1":
      return {
        workloads: [{ namespace: "search", seed: { name: "search-reindex", kind: "Deployment", image: "ghcr.io/acme/search-indexer:1.22.0", replicas: 0, component: "worker", cpu: "500m", memory: "1Gi" } }],
        scaledObjects: [
          {
            name: "payments-worker",
            namespace: "payments",
            state: "active",
            lastActive: 0,
            spec: { scaleTargetRef: deployment("payments-worker"), pollingInterval: 15, cooldownPeriod: 300, minReplicaCount: 2, maxReplicaCount: 12, fallback: { failureThreshold: 3, replicas: 4 }, triggers: [rabbitmq("payments.settlements", "20")] },
          },
          {
            name: "payments-api",
            namespace: "payments",
            state: "active",
            lastActive: 0,
            spec: { scaleTargetRef: deployment("payments-api"), minReplicaCount: 3, maxReplicaCount: 16, triggers: [rps("payments", "payments-api", "120"), { type: "cpu", metricType: "Utilization", metadata: { value: "70", containerName: "payments-api" } }] },
          },
          {
            name: "storefront-web",
            namespace: "storefront",
            state: "active",
            lastActive: 0,
            spec: {
              scaleTargetRef: deployment("storefront-web"),
              minReplicaCount: 3,
              maxReplicaCount: 24,
              advanced: { horizontalPodAutoscalerConfig: { behavior: { scaleDown: { stabilizationWindowSeconds: 600, policies: [{ type: "Percent", value: 25, periodSeconds: 60 }] } } } },
              triggers: [rps("storefront", "storefront-web", "80"), { type: "cron", name: "shop-hours", metadata: { timezone: "Europe/Berlin", start: "0 8 * * *", end: "0 22 * * *", desiredReplicas: "6" } }],
            },
          },
          {
            name: "search-api",
            namespace: "search",
            state: "fallback",
            failures: 46,
            lastActive: 25 * MIN,
            spec: {
              scaleTargetRef: deployment("search-api"),
              minReplicaCount: 2,
              maxReplicaCount: 10,
              fallback: { failureThreshold: 3, replicas: 3, behavior: "static" },
              triggers: [{ ...rps("search", "search-api", "50"), metadata: { ...rps("search", "search-api", "50").metadata, serverAddress: "https://thanos-query.metrics.acme.io", authModes: "bearer" }, authenticationRef: { name: "search-thanos" } }],
            },
            events: [
              { type: "Warning", reason: "KEDAScalerFailed", message: `prometheus query api returned error. status: 401 response: {"error":"token is expired"}`, ageMs: MIN, firstAgeMs: 24 * MIN, count: 46 },
              { type: "Warning", reason: "ScaledObjectFallbackActivated", message: "At least one trigger is falling back on this scaled object", ageMs: 23 * MIN },
            ],
          },
          {
            name: "search-reindex",
            namespace: "search",
            state: "idle",
            lastActive: 3 * HOUR + 12 * MIN,
            spec: { scaleTargetRef: deployment("search-reindex"), cooldownPeriod: 600, minReplicaCount: 0, maxReplicaCount: 10, triggers: [{ type: "gcp-pubsub", metadata: { subscriptionName: "search-reindex", mode: "SubscriptionSize", value: "50" }, authenticationRef: { name: "gcp-workload-identity", kind: "ClusterTriggerAuthentication" } }] },
            events: [{ type: "Normal", reason: "KEDAScaleTargetDeactivated", message: "Deactivated apps/v1.Deployment search/search-reindex from 2 to 0", ageMs: 3 * HOUR }],
          },
        ],
        scaledJobs: [
          {
            name: "invoice-render",
            namespace: "payments",
            image: "ghcr.io/acme/payments-worker:3.8.2",
            state: "active",
            lastActive: 0,
            spec: { pollingInterval: 30, maxReplicaCount: 20, successfulJobsHistoryLimit: 5, failedJobsHistoryLimit: 3, scalingStrategy: { strategy: "accurate" }, triggers: [rabbitmq("payments.invoices", "50")] },
            jobs: [{ age: 2 * MIN }, { age: 4 * MIN }, { age: 17 * MIN, ran: 6 * MIN }, { age: 31 * MIN, ran: 8 * MIN }, { age: 52 * MIN, ran: 5 * MIN }, { age: 5 * HOUR, ran: 9 * MIN, failed: true }],
          },
        ],
        others: [
          rabbitmqAuth,
          gcpAuth,
          { apiVersion: API, kind: "TriggerAuthentication", name: "search-thanos", namespace: "search", spec: { boundServiceAccountToken: [{ parameter: "bearerToken", serviceAccountName: "default" }] } },
          {
            apiVersion: API,
            kind: "TriggerAuthentication",
            name: "storefront-vault",
            namespace: "storefront",
            spec: { hashiCorpVault: { address: "https://vault.acme.io", authentication: "kubernetes", mount: "kubernetes-prod-eu", role: "storefront-keda", credential: { serviceAccountName: "default" }, secrets: [{ parameter: "password", path: "secret/data/storefront/redis", key: "password" }] } },
          },
          {
            apiVersion: "eventing.keda.sh/v1alpha1",
            kind: "ClusterCloudEventSource",
            name: "platform-events",
            spec: { clusterName: c.name, destination: { http: { uri: "https://events.acme.io/keda" } }, eventSubscription: { includedEventTypes: ["keda.scaledobject.failed.v1", "keda.scaledjob.failed.v1", "keda.scaledobject.paused.v1"] } },
            status: cloudEventSourceStatus(true),
          },
          { apiVersion: "eventing.keda.sh/v1alpha1", kind: "CloudEventSource", name: "payments-scaling", namespace: "payments", spec: { clusterName: c.name, destination: { http: { uri: "http://payments-api.payments.svc/hooks/keda" } } }, status: cloudEventSourceStatus(true) },
        ],
      }
    case "prod-us-east-1":
      return {
        workloads: [],
        scaledObjects: [
          {
            name: "payments-worker",
            namespace: "payments",
            state: "active",
            lastActive: 0,
            spec: {
              scaleTargetRef: deployment("payments-worker"),
              minReplicaCount: 1,
              maxReplicaCount: 10,
              triggers: [{ type: "aws-sqs-queue", metadata: { queueURL: "https://sqs.us-east-1.amazonaws.com/402881733914/payments-settlements", queueLength: "20", awsRegion: "us-east-1" }, authenticationRef: { name: "aws-pod-identity", kind: "ClusterTriggerAuthentication" } }],
            },
          },
          {
            name: "storefront-web",
            namespace: "storefront",
            state: "paused",
            lastActive: 20 * HOUR,
            annotations: { [PAUSED_REPLICAS_ANNOTATION]: "6", [PAUSED_SINCE]: ago(20 * HOUR) },
            spec: { scaleTargetRef: deployment("storefront-web"), minReplicaCount: 3, maxReplicaCount: 24, triggers: [rps("storefront", "storefront-web", "80")] },
            events: [{ type: "Normal", reason: "ScaledObjectPaused", message: "ScaledObject is paused", ageMs: 20 * HOUR }],
          },
        ],
        scaledJobs: [
          {
            name: "image-resize",
            namespace: "storefront",
            image: "ghcr.io/acme/storefront-media:2.14.1",
            state: "active",
            lastActive: 0,
            spec: {
              maxReplicaCount: 30,
              successfulJobsHistoryLimit: 3,
              failedJobsHistoryLimit: 3,
              triggers: [{ type: "aws-sqs-queue", metadata: { queueURL: "https://sqs.us-east-1.amazonaws.com/402881733914/storefront-images", queueLength: "10", awsRegion: "us-east-1" }, authenticationRef: { name: "aws-pod-identity", kind: "ClusterTriggerAuthentication" } }],
            },
            jobs: [{ age: MIN }, { age: 6 * MIN, ran: 3 * MIN }, { age: 11 * MIN, ran: 2 * MIN }, { age: 26 * MIN, ran: 4 * MIN }],
          },
        ],
        others: [{ apiVersion: API, kind: "ClusterTriggerAuthentication", name: "aws-pod-identity", spec: { podIdentity: { provider: "aws", identityOwner: "keda" } } }],
      }
    case "staging-eu-west-1":
      return {
        workloads: [
          { namespace: "storefront", seed: { name: "storefront-preview", kind: "Deployment", image: "ghcr.io/acme/storefront-web:pr-4812", replicas: 0, port: 8080, component: "preview", cpu: "100m", memory: "256Mi" } },
          { namespace: "search", seed: { name: "search-docs", kind: "Deployment", image: "ghcr.io/acme/search-docs:0.9.3", replicas: 1, port: 8080, component: "docs", cpu: "50m", memory: "64Mi" } },
        ],
        scaledObjects: [
          {
            name: "payments-worker",
            namespace: "payments",
            state: "error",
            spec: { scaleTargetRef: deployment("payments-worker"), minReplicaCount: 1, maxReplicaCount: 4, triggers: [rabbitmq("payments.settlements", "20")] },
            events: [{ type: "Warning", reason: "KEDAScalerFailed", message: `error parsing rabbitmq metadata: missing required parameter "host" in [authParams triggerMetadata resolvedEnv]`, ageMs: 20 * 1000, firstAgeMs: 26 * HOUR, count: 3120 }],
          },
          { name: "storefront-web", namespace: "storefront", state: "active", lastActive: 0, spec: { scaleTargetRef: deployment("storefront-web"), minReplicaCount: 1, maxReplicaCount: 4, triggers: [{ type: "cpu", metricType: "Utilization", metadata: { value: "75" } }] } },
          {
            name: "search-reranker",
            namespace: "search",
            state: "invalid",
            spec: { scaleTargetRef: deployment("search-reranker"), maxReplicaCount: 5, triggers: [rps("search", "search-reranker", "10")] },
            events: [{ type: "Warning", reason: "ScaledObjectCheckFailed", message: `ScaledObject doesn't have correct scaleTargetRef specification: deployments.apps "search-reranker" not found`, ageMs: 5 * MIN, firstAgeMs: 2 * DAY, count: 310 }],
          },
          {
            name: "search-docs",
            namespace: "search",
            state: "active",
            lastActive: 0,
            spec: { scaleTargetRef: deployment("search-docs"), minReplicaCount: 0, maxReplicaCount: 3, triggers: [{ type: "external-push", metadata: { scalerAddress: HTTP_SCALER, interceptorRoute: "search-docs" } }] },
          },
        ],
        scaledJobs: [
          {
            name: "invoice-render",
            namespace: "payments",
            image: "ghcr.io/acme/payments-worker:3.9.0-rc.1",
            state: "paused",
            annotations: { [PAUSED_ANNOTATION]: "true", [PAUSED_SINCE]: ago(2 * DAY) },
            lastActive: 2 * DAY,
            spec: { maxReplicaCount: 5, triggers: [rabbitmq("payments.invoices", "50")] },
            jobs: [{ age: 2 * DAY + HOUR, ran: 7 * MIN }],
          },
        ],
        others: [
          rabbitmqAuth,
          {
            apiVersion: "http.keda.sh/v1alpha1",
            kind: "HTTPScaledObject",
            name: "storefront-preview",
            namespace: "storefront",
            spec: { hosts: ["pr-4812.preview.shop.acme.io"], pathPrefixes: ["/"], scaleTargetRef: { apiVersion: "apps/v1", kind: "Deployment", name: "storefront-preview", service: "storefront-preview", port: 80 }, replicas: { min: 0, max: 3 }, scaledownPeriod: 600, scalingMetric: { requestRate: { targetValue: 20, granularity: "1s", window: "1m" } } },
          },
          {
            apiVersion: "http.keda.sh/v1beta1",
            kind: "InterceptorRoute",
            name: "search-docs",
            namespace: "search",
            spec: {
              target: { service: "search-docs", port: 80 },
              rules: [{ hosts: ["search-docs.staging.acme.io"], paths: [{ value: "/" }] }],
              scalingMetric: { concurrency: { targetValue: 50 } },
              coldStart: { maxPendingRequests: 100, overflow: "Reject" },
              timeouts: { readiness: "20s", request: "60s" },
            },
          },
          { apiVersion: "eventing.keda.sh/v1alpha1", kind: "CloudEventSource", name: "payments-scaling", namespace: "payments", spec: { clusterName: c.name, destination: { http: { uri: "http://keda-hooks.payments.svc/events" } } }, status: cloudEventSourceStatus(false) },
        ],
      }
    default:
      return { workloads: [], scaledObjects: [], scaledJobs: [], others: [] }
  }
}

/** A Deployment KEDA scales, with its ReplicaSet, pods and, where it listens, its Service. */
function scaledWorkload(t: BuildCtx, ns: string, seed: WorkloadSeed, team: string | undefined): K8sObject[] {
  const age = t.r.int(4, 40) * DAY
  const deploy = makeWorkload(t, ns, seed, team, age)
  deploy.metadata.annotations = { ...deploy.metadata.annotations, "deployment.kubernetes.io/revision": "1" }
  const replicas = seed.replicas ?? 1
  const rs = makeReplicaSet(t, deploy, templateHash(deploy.spec.template), replicas, age)
  const pods = Array.from({ length: replicas }, () => makePod(t, rs, rs.spec.template, `${rs.metadata.name}-${t.r.hash(5)}`, "Running", t.r.int(1, 20) * HOUR))
  workloadStatus(rs, pods)
  workloadStatus(deploy, pods)
  return [deploy, rs, ...pods, ...(seed.port ? [makeService(t, ns, seed.name, seed.port, workloadLabels(ns, seed, team), age)] : [])]
}

/** A ScaledJob's Job and its pod: running, or finished `ran` after it started. */
function jobRun(t: BuildCtx, sj: K8sObject, run: ScaledJobSeed["jobs"][number]): K8sObject[] {
  const job = kedaJob(t, sj, run.age)
  const ids = { "batch.kubernetes.io/controller-uid": job.metadata.uid!, "batch.kubernetes.io/job-name": job.metadata.name }
  job.spec.selector = { matchLabels: { "batch.kubernetes.io/controller-uid": job.metadata.uid } }
  Object.assign(job.spec.template.metadata.labels, ids)
  const started = ago(run.age)
  const pod = makePod(t, job, job.spec.template, `${job.metadata.name}-${t.r.hash(5)}`, "Running", run.age)
  pod.spec.restartPolicy = "Never"
  pod.status.containerStatuses.forEach((s: { restartCount: number; lastState?: unknown }) => ((s.restartCount = 0), delete s.lastState))
  if (run.ran === undefined) {
    job.status = { startTime: started, active: 1, ready: 1 }
    return [job, pod]
  }
  const finished = ago(run.age - run.ran)
  const terminated = { exitCode: run.failed ? 1 : 0, reason: run.failed ? "Error" : "Completed", startedAt: started, finishedAt: finished }
  pod.status.phase = run.failed ? "Failed" : "Succeeded"
  pod.status.conditions = pod.status.conditions.map((x: { type: string }) => (x.type === "Ready" || x.type === "ContainersReady" ? { ...x, status: "False", reason: "PodCompleted" } : x))
  pod.status.containerStatuses = pod.status.containerStatuses.map((s: object) => ({ ...s, ready: false, started: false, state: { terminated } }))
  job.status = run.failed
    ? { startTime: started, failed: 1, conditions: [{ type: "Failed", status: "True", reason: "DeadlineExceeded", message: "Job was active longer than specified deadline", lastTransitionTime: finished }] }
    : { startTime: started, completionTime: finished, succeeded: 1, conditions: [{ type: "Complete", status: "True", lastTransitionTime: finished }] }
  return [job, pod]
}

export function kedaObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasKeda(c)) return []
  const t: BuildCtx = { ...ctx, r: rng(`keda:${c.name}`) }
  const seeds = seedsOf(c)
  const team = (ns: string) => c.namespaces.find((n) => n.name === ns)?.team
  const owner = (ns: string) => (team(ns) ? { team: team(ns)! } : undefined)
  const out: K8sObject[] = []
  for (const w of seeds.workloads) out.push(...scaledWorkload(t, w.namespace, w.seed, team(w.namespace)))
  const target = (so: K8sObject) => [...objs, ...out].find((o) => o.kind === (so.spec.scaleTargetRef.kind ?? "Deployment") && o.metadata.namespace === so.metadata.namespace && o.metadata.name === so.spec.scaleTargetRef.name)

  /** A ScaledObject, its HPA and what KEDA said of it. */
  const scaled = (so: K8sObject, s: Pick<ScaledObjectSeed, "state" | "lastActive" | "failures" | "events">, age: number) => {
    const w = target(so)
    so.status = scaledObjectStatus(so, w, s.state, { failures: s.failures, ...(s.lastActive !== undefined ? { lastActive: ago(s.lastActive || t.r.int(1, 25) * 1000) } : {}) })
    out.push(so)
    if (w && s.state !== "paused" && s.state !== "error") out.push(kedaHpa(t, so, w, s.state, age - 20 * 1000))
    if (w && s.state !== "error") out.push(makeEvent(t, so, "Normal", "KEDAScalersStarted", `Scaler ${triggersOf(so)[0].type} is built`, { ageMs: Math.min(age, t.r.int(2, 30) * HOUR), source: "keda-operator" }))
    for (const e of s.events ?? []) out.push(makeEvent(t, so, e.type, e.reason, e.message, { ageMs: e.ageMs, firstAgeMs: e.firstAgeMs, count: e.count, source: "keda-operator" }))
  }

  for (const s of seeds.scaledObjects) {
    const age = t.r.int(5, 90) * DAY
    scaled({ apiVersion: API, kind: "ScaledObject", metadata: meta(t, s.name, s.namespace, age, { labels: { app: s.name, ...owner(s.namespace), "scaledobject.keda.sh/name": s.name }, ...(s.annotations ? { annotations: s.annotations } : {}), finalizers: ["finalizer.keda.sh"] }), spec: s.spec }, s, age)
  }
  for (const s of seeds.scaledJobs) {
    const age = t.r.int(5, 90) * DAY
    const sj: K8sObject = {
      apiVersion: API,
      kind: "ScaledJob",
      metadata: meta(t, s.name, s.namespace, age, { labels: { app: s.name, ...owner(s.namespace) }, ...(s.annotations ? { annotations: s.annotations } : {}), finalizers: ["finalizer.keda.sh"] }),
      spec: { jobTargetRef: { ...renderJob(s.image), template: { metadata: { labels: { app: s.name } }, spec: { ...renderJob(s.image).template.spec, containers: renderJob(s.image).template.spec.containers.map((x) => ({ ...x, name: s.name, args: [s.name] })) } } }, ...s.spec },
    }
    sj.status = scaledJobStatus(sj, s.state, ago(s.lastActive || t.r.int(1, 25) * 1000))
    out.push(sj)
    for (const run of s.jobs) {
      out.push(...jobRun(t, sj, run))
      out.push(makeEvent(t, sj, "Normal", "KEDAJobsCreated", "Created 1 jobs", { ageMs: run.age, source: "keda-operator" }))
    }
  }
  for (const s of seeds.others) {
    const age = t.r.int(5, 90) * DAY
    const obj: K8sObject = { apiVersion: s.apiVersion, kind: s.kind, metadata: meta(t, s.name, s.namespace, age, { labels: { ...(s.namespace ? owner(s.namespace) : { team: "platform" }) } }), spec: s.spec, ...(s.status ? { status: s.status } : {}) }
    if (obj.kind === "HTTPScaledObject") {
      obj.status = httpScaledObjectStatus(obj, ago(age - 5 * 1000))
      scaled(httpScaledObjectChild(t, obj, age - 1000), { state: "idle", lastActive: 5 * HOUR + 40 * MIN }, age)
    }
    if (obj.kind === "InterceptorRoute") obj.status = interceptorRouteStatus(obj, ago(age))
    out.push(obj)
  }
  // The Secret the RabbitMQ consumers sign in with. Staging's still holds the key's former name.
  if (seeds.others.includes(rabbitmqAuth)) {
    out.push({
      apiVersion: "v1",
      kind: "Secret",
      metadata: meta(t, "rabbitmq-consumer", "payments", 80 * DAY, { labels: { app: "payments-worker", ...owner("payments") } }),
      type: "Opaque",
      data: { [shortName(c.name) === "staging" ? "uri" : "host"]: btoa("amqp://payments:********@rabbitmq.payments-mq:5672/payments") },
    })
  }
  for (const auth of out.filter((o) => o.kind === "TriggerAuthentication" || o.kind === "ClusterTriggerAuthentication")) auth.status = authStatus(auth, out)
  return out
}
