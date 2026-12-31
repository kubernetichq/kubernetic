// Knative on staging: what the storefront runs only while something asks for
// it, in `shop-events`. Serving's services are each in a state worth showing:
// `thumbnails` tries a new revision on a fifth of its traffic, `receipts` has
// scaled to zero, and `newsletter`'s last revision names an image that isn't
// there, so the one before still serves. Eventing's broker passes the shop's
// events on to them, to a plain Service (`order-log`, of the same kind's name)
// and to one that isn't there; another broker's settings are missing.
//
// What they do when changed is the server's (`reconcileKnative`); this is
// where they start, and what both read.

import type { K8sObject } from "../../types"
import { makeEvent, makePod, makeReplicaSet, meta, ownerRef, templateHash, workloadStatus, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const KNATIVE_SERVING_NS = "knative-serving"
export const KNATIVE_EVENTING_NS = "knative-eventing"
export const KOURIER_NS = "kourier-system"
export const KNATIVE_APPS_NS = "shop-events"
const SERVING = "serving.knative.dev/v1"
const EVENTING = "eventing.knative.dev/v1"
const LABEL = "serving.knative.dev"
const DOMAIN = "staging.acme.io"
const QUEUE_PROXY = "gcr.io/knative-releases/knative.dev/serving/cmd/queue:v1.24.2"

export const hasKnative = (c: ClusterSeed) => c.namespaces.some((n) => n.name === KNATIVE_SERVING_NS)
const isServing = (kind: string) => (o: K8sObject) => o.kind === kind && o.apiVersion.startsWith("serving.knative.dev/")
const isEventing = (kind: string) => (o: K8sObject) => o.kind === kind && o.apiVersion.startsWith("eventing.knative.dev/")
export const isKnativeService = isServing("Service")
export const isRevision = isServing("Revision")
export const isBroker = isEventing("Broker")
export const isTrigger = isEventing("Trigger")
export const isKnative = (o: K8sObject) => o.apiVersion.startsWith("serving.knative.dev/") || o.apiVersion.startsWith("eventing.knative.dev/")

type Condition = { type: string; status: "True" | "False" | "Unknown"; reason?: string; message?: string; severity?: string; lastTransitionTime: string }
const conditionOf = (o: K8sObject | undefined, type: string): Condition | undefined => o?.status?.conditions?.find((c: Condition) => c.type === type)
const isReady = (o: K8sObject | undefined) => conditionOf(o, "Ready")?.status === "True"

/** Conditions, each keeping when it last changed. */
function conditions(before: K8sObject, at: string, list: Omit<Condition, "lastTransitionTime">[]): Condition[] {
  return list.map((c) => ({ ...c, lastTransitionTime: ((was) => (was?.status === c.status ? was.lastTransitionTime : at))(conditionOf(before, c.type)) }))
}

// ---------------------------------------------------------------- Serving

/** The image its registry doesn't have, so its digest can't be resolved. */
export const isMissingImage = (image: string) => /missing|no-such/.test(image)

export const generationOf = (rev: K8sObject) => Number(rev.metadata.labels?.[`${LABEL}/configurationGeneration`] ?? 0)
/** A Service's revisions, the newest first. */
export const revisionsOf = (svc: K8sObject, objs: K8sObject[]) =>
  objs.filter((o) => isRevision(o) && o.metadata.namespace === svc.metadata.namespace && o.metadata.labels?.[`${LABEL}/service`] === svc.metadata.name).sort((a, b) => generationOf(b) - generationOf(a))

const templateOf = (svc: K8sObject) => ({ annotations: svc.spec.template?.metadata?.annotations ?? {}, spec: svc.spec.template?.spec })
const own = (annotations: Record<string, string> | undefined) => Object.fromEntries(Object.entries(annotations ?? {}).filter(([k]) => !k.startsWith(`${LABEL}/`)))
/** Whether a revision is what its Service's template says now. */
export const isOfTemplate = (rev: K8sObject | undefined, svc: K8sObject) => !!rev && templateHash({ annotations: own(rev.metadata.annotations), spec: rev.spec }) === templateHash(templateOf(svc))

/** The Configuration and Route a Service makes, of its name. */
export function partsOf(ctx: BuildCtx, svc: K8sObject, ageMs: number): { configuration: K8sObject; route: K8sObject } {
  const of = (kind: string, spec: unknown): K8sObject => ({
    apiVersion: SERVING,
    kind,
    metadata: meta(ctx, svc.metadata.name, svc.metadata.namespace, ageMs, { labels: { [`${LABEL}/service`]: svc.metadata.name }, ownerReferences: [ownerRef(svc)] }),
    spec: spec as K8sObject["spec"],
    status: {},
  })
  return { configuration: of("Configuration", { template: structuredClone(svc.spec.template) }), route: of("Route", { traffic: structuredClone(svc.spec.traffic) }) }
}

export function makeRevision(ctx: BuildCtx, svc: K8sObject, configuration: K8sObject, generation: number, ageMs: number): K8sObject {
  const { name, namespace, uid } = svc.metadata
  return {
    apiVersion: SERVING,
    kind: "Revision",
    metadata: meta(ctx, `${name}-${String(generation).padStart(5, "0")}`, namespace, ageMs, {
      labels: {
        [`${LABEL}/configuration`]: name,
        [`${LABEL}/configurationGeneration`]: String(generation),
        [`${LABEL}/configurationUID`]: configuration.metadata.uid!,
        [`${LABEL}/routingState`]: "pending",
        [`${LABEL}/service`]: name,
        [`${LABEL}/serviceUID`]: uid!,
      },
      annotations: { ...templateOf(svc).annotations },
      ownerReferences: [ownerRef(configuration)],
    }),
    spec: structuredClone(svc.spec.template.spec),
    status: {},
  }
}

/** Its Deployment: the application's container, and Knative's queue-proxy in front of it. */
export function revisionDeployment(ctx: BuildCtx, rev: K8sObject, replicas: number, ageMs: number): K8sObject {
  const { name, namespace, uid, labels } = rev.metadata
  const all = { ...labels, app: name, [`${LABEL}/revision`]: name, [`${LABEL}/revisionUID`]: uid! }
  const queue = { name: "queue-proxy", image: QUEUE_PROXY, ports: [{ name: "http-queueadm", containerPort: 8022 }, { name: "http-autometric", containerPort: 9090 }], resources: { requests: { cpu: "25m" } } }
  return {
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: meta(ctx, `${name}-deployment`, namespace, ageMs, { labels: all, annotations: { "deployment.kubernetes.io/revision": "1" }, ownerReferences: [ownerRef(rev)] }),
    spec: { replicas, selector: { matchLabels: { [`${LABEL}/revisionUID`]: uid! } }, strategy: { type: "RollingUpdate" }, template: { metadata: { labels: all }, spec: { containers: [...structuredClone(rev.spec.containers), queue] } } },
    status: {},
  }
}

/** What the revision controller says of one: running, scaled to zero, or never up. `undefined` replicas: still coming up. */
export function revisionStatus(rev: K8sObject, replicas: number | undefined, at: string) {
  const image: string = rev.spec.containers[0].image
  if (isMissingImage(image)) {
    const why = { reason: "ContainerMissing", message: `Unable to fetch image "${image}": failed to resolve image to digest: HEAD https://${image.replace(/:([^:]*)$/, "/manifests/$1")}: unexpected status code 404 Not Found` }
    return { observedGeneration: 1, conditions: conditions(rev, at, [{ type: "ContainerHealthy", status: "False", ...why }, { type: "Ready", status: "False", ...why }, { type: "ResourcesAvailable", status: "Unknown", reason: "ResolvingDigests" }]) }
  }
  if (replicas === undefined) return { observedGeneration: 1, conditions: conditions(rev, at, [{ type: "Active", status: "Unknown", reason: "Deploying", severity: "Info" }, { type: "ContainerHealthy", status: "Unknown" }, { type: "Ready", status: "Unknown", reason: "Deploying" }, { type: "ResourcesAvailable", status: "Unknown", reason: "Deploying" }]) }
  const active: Omit<Condition, "lastTransitionTime"> = replicas ? { type: "Active", status: "True", severity: "Info" } : { type: "Active", status: "False", severity: "Info", reason: "NoTraffic", message: "The target is not receiving traffic." }
  return {
    observedGeneration: 1,
    actualReplicas: replicas,
    desiredReplicas: replicas,
    containerStatuses: [{ name: rev.spec.containers[0].name, imageDigest: `${image.replace(/:[^:/]*$/, "")}@sha256:${rng(image).hash(64)}` }],
    conditions: conditions(rev, at, [active, { type: "ContainerHealthy", status: "True" }, { type: "Ready", status: "True" }, { type: "ResourcesAvailable", status: "True" }]),
  }
}

type Traffic = { revisionName?: string; latestRevision?: boolean; percent?: number; tag?: string; url?: string }

/** Says of a Service, its Configuration and its Route what its revisions make of them, and marks those that traffic is sent to. */
export function knativeServiceStatus(svc: K8sObject, configuration: K8sObject, route: K8sObject, revisions: K8sObject[], at: string) {
  const { name, namespace } = svc.metadata
  const created = revisions[0]
  const ready = revisions.find(isReady)
  const failed = conditionOf(created, "Ready")?.status === "False"
  const configured: Omit<Condition, "lastTransitionTime"> = isReady(created)
    ? { type: "Ready", status: "True" }
    : failed
      ? { type: "Ready", status: "False", reason: "RevisionFailed", message: `Revision "${created.metadata.name}" failed with message: ${conditionOf(created, "Ready")?.message}.` }
      : { type: "Ready", status: "Unknown" }
  const latest = { ...(created ? { latestCreatedRevisionName: created.metadata.name } : {}), ...(ready ? { latestReadyRevisionName: ready.metadata.name } : {}) }
  configuration.status = { observedGeneration: configuration.metadata.generation, conditions: conditions(configuration, at, [configured]), ...latest }

  const wanted: Traffic[] = svc.spec.traffic
  const missing = wanted.find((t) => (t.latestRevision ? !ready : !isReady(revisions.find((r) => r.metadata.name === t.revisionName))))
  const routed: Omit<Condition, "lastTransitionTime"> = !missing
    ? { type: "Ready", status: "True" }
    : missing.latestRevision && !failed
      ? { type: "Ready", status: "Unknown" }
      : { type: "Ready", status: "False", reason: "RevisionMissing", message: missing.latestRevision ? `Configuration "${name}" does not have any ready Revision.` : `Revision "${missing.revisionName}" referenced in traffic not found.` }
  const host = `${name}.${namespace}`
  const visible = svc.metadata.labels?.["networking.knative.dev/visibility"] === "cluster-local" ? "svc.cluster.local" : DOMAIN
  const reach = { url: `http://${host}.${visible}`, address: { url: `http://${host}.svc.cluster.local` } }
  // One it can't send to leaves the traffic where it was.
  const traffic: Traffic[] = missing
    ? (route.status?.traffic ?? [])
    : wanted.map((t) => ({ latestRevision: !!t.latestRevision, percent: t.percent ?? 0, revisionName: t.latestRevision ? ready!.metadata.name : t.revisionName, ...(t.tag ? { tag: t.tag, url: `http://${t.tag}-${host}.${visible}` } : {}) }))
  route.status = { observedGeneration: route.metadata.generation, ...reach, conditions: conditions(route, at, [{ ...routed, type: "AllTrafficAssigned" }, ...(missing ? [] : [{ type: "IngressReady", status: "True" as const }]), routed]), traffic }

  const worst = [configured, routed].find((c) => c.status === "False") ?? [configured, routed].find((c) => c.status === "Unknown") ?? configured
  svc.status = {
    observedGeneration: svc.metadata.generation,
    ...reach,
    ...latest,
    conditions: conditions(svc, at, [{ ...configured, type: "ConfigurationsReady" }, worst, { ...routed, type: "RoutesReady" }]),
    traffic,
  }
  // The newest too, whether it came up or not.
  const used = new Set([created?.metadata.name, ...traffic.map((t) => t.revisionName)])
  for (const r of revisions) r.metadata.labels![`${LABEL}/routingState`] = used.has(r.metadata.name) ? "active" : "reserve"
}

/** Fills in what Knative's webhook does: the container's name, the timeout, all traffic to the latest. */
export function defaultKnative(o: K8sObject) {
  if (isKnativeService(o)) {
    const spec = o.spec.template?.spec
    if (spec) {
      spec.containerConcurrency ??= 0
      spec.timeoutSeconds ??= 300
      spec.enableServiceLinks ??= false
      for (const c of spec.containers ?? []) {
        c.name ??= "user-container"
        c.resources ??= {}
        c.readinessProbe ??= { successThreshold: 1, tcpSocket: { port: 0 } }
      }
    }
    if (!o.spec.traffic?.length) o.spec.traffic = [{ latestRevision: true, percent: 100 }]
    for (const t of o.spec.traffic as Traffic[]) t.latestRevision ??= !t.revisionName
  }
  if (isBroker(o)) {
    o.metadata.annotations = { "eventing.knative.dev/broker.class": "MTChannelBasedBroker", ...o.metadata.annotations }
    o.spec ??= {}
    o.spec.config ??= { apiVersion: "v1", kind: "ConfigMap", name: "config-br-default-channel", namespace: KNATIVE_EVENTING_NS }
    o.spec.delivery ??= { backoffDelay: "PT0.2S", backoffPolicy: "exponential", retry: 10 }
  }
  if (isTrigger(o)) {
    o.spec.broker ??= "default"
    o.spec.filter ??= {}
    o.metadata.labels = { ...o.metadata.labels, "eventing.knative.dev/broker": o.spec.broker }
    if (o.spec.subscriber?.ref) o.spec.subscriber.ref.namespace ??= o.metadata.namespace
  }
}

/** What Knative's webhook turns away. */
export function knativeDenial(o: K8sObject, before?: K8sObject): string | undefined {
  const denied = (hook: string, why: string) => `admission webhook "validation.webhook.${hook}.knative.dev" denied the request: validation failed: ${why}`
  if (isKnativeService(o) && o.spec?.traffic?.length) {
    const traffic: Traffic[] = o.spec.traffic
    const sum = traffic.reduce((n, t) => n + (t.percent ?? 0), 0)
    if (sum !== 100) return denied("serving", `Traffic targets sum to ${sum}, want 100: spec.traffic`)
    const both = traffic.findIndex((t) => t.latestRevision && t.revisionName)
    if (both >= 0) return denied("serving", `may not set revisionName "${traffic[both].revisionName}" when latestRevision is true: spec.traffic[${both}].latestRevision`)
    const set = traffic.findIndex((t) => t.url)
    if (set >= 0) return denied("serving", `must not set the field(s): spec.traffic[${set}].url`)
  }
  if (isTrigger(o)) {
    if (!o.spec?.subscriber?.ref && !o.spec?.subscriber?.uri) return denied("eventing", "expected at least one, got none: spec.subscriber.ref, spec.subscriber.uri")
    if (before && before.spec.broker !== o.spec.broker) return denied("eventing", `Immutable fields changed (-old +new): spec, broker: - "${before.spec.broker}", + "${o.spec.broker}"`)
  }
  return undefined
}

// ---------------------------------------------------------------- Eventing

export function brokerStatus(broker: K8sObject, objs: K8sObject[], at: string) {
  const config = broker.spec.config as { name: string; namespace?: string }
  const ns = config.namespace ?? broker.metadata.namespace
  // The default's own, which the seed leaves out of `knative-eventing`.
  const found = ns === KNATIVE_EVENTING_NS || objs.some((o) => o.kind === "ConfigMap" && o.metadata.namespace === ns && o.metadata.name === config.name)
  const observedGeneration = broker.metadata.generation
  if (!found) {
    const why = { status: "False" as const, reason: "ChannelTemplateFailed", message: `Error on setting up the ChannelTemplate: configmap "${config.name}" not found` }
    return { observedGeneration, conditions: conditions(broker, at, [...["Addressable", "FilterReady", "IngressReady"].map((type) => ({ type, status: "Unknown" as const })), { type: "Ready", ...why }, { type: "TriggerChannelReady", ...why }]) }
  }
  return {
    observedGeneration,
    address: { name: "http", url: `http://broker-ingress.${KNATIVE_EVENTING_NS}.svc.cluster.local/${broker.metadata.namespace}/${broker.metadata.name}` },
    conditions: conditions(broker, at, ["Addressable", "FilterReady", "IngressReady", "Ready", "TriggerChannelReady"].map((type) => ({ type, status: "True" as const }))),
  }
}

export function triggerStatus(trigger: K8sObject, objs: K8sObject[], at: string) {
  const ns = trigger.metadata.namespace
  const observedGeneration = trigger.metadata.generation
  const broker = objs.find((o) => isBroker(o) && o.metadata.namespace === ns && o.metadata.name === trigger.spec.broker)
  if (!isReady(broker)) {
    const why = broker ? { reason: conditionOf(broker, "Ready")?.reason ?? "BrokerNotReady", message: conditionOf(broker, "Ready")?.message } : { reason: "BrokerDoesNotExist", message: `Broker "${trigger.spec.broker}" does not exist` }
    return { observedGeneration, conditions: conditions(trigger, at, [{ type: "BrokerReady", status: "False", ...why }, { type: "Ready", status: "False", ...why }, { type: "SubscriberResolved", status: "Unknown" }]) }
  }
  const { ref, uri } = trigger.spec.subscriber as { ref?: { apiVersion: string; kind: string; name: string; namespace?: string }; uri?: string }
  const at_ = ref?.namespace ?? ns
  const to = ref && objs.find((o) => o.kind === ref.kind && o.apiVersion === ref.apiVersion && o.metadata.namespace === at_ && o.metadata.name === ref.name)
  if (ref && !to) {
    const why = { status: "False" as const, reason: "Unable to get the Subscriber's URI", message: `failed to get object ${at_}/${ref.name}: services${ref.apiVersion === "v1" ? "" : `.${ref.apiVersion.split("/")[0]}`} "${ref.name}" not found` }
    return { observedGeneration, conditions: conditions(trigger, at, [{ type: "BrokerReady", status: "True" }, { type: "Ready", ...why }, { type: "SubscriberResolved", ...why }]) }
  }
  return {
    observedGeneration,
    subscriberUri: ref ? `${to?.status?.address?.url ?? `http://${ref.name}.${at_}.svc.cluster.local`}${uri ?? ""}` : uri,
    conditions: conditions(trigger, at, ["BrokerReady", "DependencyReady", "Ready", "SubscriberResolved", "SubscriptionReady"].map((type) => ({ type, status: "True" as const }))),
  }
}

// ---------------------------------------------------------------- the seed

export function knativeObjects(c: ClusterSeed, shared: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasKnative(c)) return []
  // On its own random stream, so the draws it takes don't reshuffle the cluster.
  const ctx = { ...shared, r: rng(`${c.name}/knative`) }
  const ns = KNATIVE_APPS_NS
  const out: K8sObject[] = []

  /** A Service with its revisions, oldest first: each one's image, age and pods. */
  const service = (name: string, scale: Record<string, string>, history: { tag: string; ageMs: number; replicas: number }[], traffic?: Traffic[]) => {
    const age = history[0].ageMs
    const annotations = Object.fromEntries(Object.entries(scale).map(([k, v]) => [`autoscaling.knative.dev/${k}`, v]))
    const svc: K8sObject = {
      apiVersion: SERVING,
      kind: "Service",
      metadata: meta(ctx, name, ns, age, { labels: { app: name, team: "team-storefront" }, annotations: { "serving.knative.dev/creator": "lena.fischer@acme.io" } }),
      spec: { template: { metadata: { annotations }, spec: { containers: [{ image: "", ports: [{ name: "http1", containerPort: 8080 }], env: [{ name: "LOG_LEVEL", value: "debug" }], resources: { requests: { cpu: "100m", memory: "128Mi" }, limits: { memory: "256Mi" } } }] } }, ...(traffic ? { traffic } : {}) },
    }
    defaultKnative(svc)
    const { configuration, route } = partsOf(ctx, svc, age)
    const revisions = history.map(({ tag, ageMs, replicas }, i) => {
      svc.spec.template.spec.containers[0].image = `ghcr.io/acme/${name}:${tag}`
      const rev = makeRevision(ctx, svc, configuration, i + 1, ageMs)
      rev.status = revisionStatus(rev, replicas, ago(ageMs - MIN))
      out.push(makeEvent(ctx, configuration, "Normal", "Created", `Created Revision "${rev.metadata.name}"`, { ageMs, source: "configuration-controller" }))
      if (!isReady(rev)) {
        out.push(makeEvent(ctx, rev, "Warning", "InternalError", conditionOf(rev, "Ready")!.message!, { count: 17, ageMs: 5 * MIN, firstAgeMs: ageMs, source: "revision-controller" }))
        return rev
      }
      const deploy = revisionDeployment(ctx, rev, replicas, ageMs)
      const rs = makeReplicaSet(ctx, deploy, templateHash(deploy.spec.template), replicas, ageMs)
      const pods = Array.from({ length: replicas }, () => makePod(ctx, rs, rs.spec.template, `${rs.metadata.name}-${ctx.r.hash(5)}`, "Running", ctx.r.int(5, 50) * MIN))
      workloadStatus(rs, pods)
      workloadStatus(deploy, pods)
      out.push(deploy, rs, ...pods)
      return rev
    })
    configuration.spec.template = structuredClone(svc.spec.template)
    for (const o of [svc, configuration]) o.metadata.generation = history.length
    knativeServiceStatus(svc, configuration, route, [...revisions].reverse(), ago(history.at(-1)!.ageMs - MIN))
    out.push(svc, configuration, route, ...revisions)
  }

  service("thumbnails", { "min-scale": "1", "max-scale": "10" }, [{ tag: "1.4.0", ageMs: 34 * DAY, replicas: 0 }, { tag: "1.5.2", ageMs: 9 * DAY, replicas: 2 }, { tag: "1.6.0-rc.1", ageMs: 3 * HOUR, replicas: 1 }], [
    { revisionName: "thumbnails-00002", latestRevision: false, percent: 80 },
    { latestRevision: true, percent: 20, tag: "next" },
  ])
  service("receipts", { "max-scale": "5" }, [{ tag: "0.9.1", ageMs: 21 * DAY, replicas: 0 }, { tag: "1.0.0", ageMs: 6 * DAY, replicas: 0 }])
  service("newsletter", { "max-scale": "3" }, [{ tag: "2.2.0", ageMs: 16 * DAY, replicas: 1 }, { tag: "2.3.0-missing", ageMs: 5 * HOUR, replicas: 0 }])

  const broker = (name: string, ageMs: number, spec: Record<string, unknown> = {}): K8sObject => ({ apiVersion: EVENTING, kind: "Broker", metadata: meta(ctx, name, ns, ageMs, { labels: { team: "team-storefront" } }), spec })
  const trigger = (name: string, ageMs: number, filter: Record<string, string>, apiVersion: string, to: string): K8sObject => ({
    apiVersion: EVENTING,
    kind: "Trigger",
    metadata: meta(ctx, name, ns, ageMs, { labels: { team: "team-storefront" } }),
    spec: { broker: "default", filter: Object.keys(filter).length ? { attributes: filter } : {}, subscriber: { ref: { apiVersion, kind: "Service", name: to } } },
  })
  const eventing = [
    broker("default", 30 * DAY),
    broker("partners", 2 * DAY, { config: { apiVersion: "v1", kind: "ConfigMap", name: "partners-channel", namespace: ns } }),
    trigger("everything", 29 * DAY, {}, "v1", "order-log"),
    trigger("send-receipt", 21 * DAY, { type: "io.acme.order.paid" }, SERVING, "receipts"),
    trigger("make-thumbnails", 20 * DAY, { type: "io.acme.product.updated", source: "/catalog" }, SERVING, "thumbnails"),
    trigger("loyalty-points", 4 * HOUR, { type: "io.acme.order.paid" }, SERVING, "loyalty"),
  ]
  for (const o of eventing) {
    defaultKnative(o)
    const age = Date.now() - Date.parse(o.metadata.creationTimestamp!)
    const everything = [...objs, ...out, ...eventing]
    o.status = isBroker(o) ? brokerStatus(o, everything, ago(age)) : triggerStatus(o, everything, ago(age))
    const why = conditionOf(o, "Ready")
    if (why?.status === "False") out.push(makeEvent(ctx, o, "Warning", "InternalError", why.message!.replace(/^.*ChannelTemplate: /, ""), { count: 12, ageMs: 6 * MIN, firstAgeMs: age, source: `${o.kind.toLowerCase()}-controller` }))
  }
  return [...out, ...eventing]
}
