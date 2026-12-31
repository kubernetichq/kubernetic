// Argo Rollouts in production and on staging, with an application of each
// team's: search's suggestions, storefront's recommendations and payments'
// fraud check. In production one canary waits to be promoted and one
// blue-green to be switched; on staging an analysis turned one back.
//
// What they do when promoted, aborted or changed is the server's
// (`reconcileRollout`); this is where they start, and what both read.

import type { K8sObject } from "../../types"
import { makePod, makeService, meta, ownerRef, templateHash, workloadLabels, workloadStatus, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng, type Rng } from "../rand"
import type { ClusterSeed } from "./fleet"

export const ROLLOUTS_NS = "argo-rollouts"
export const REVISION = "rollout.argoproj.io/revision"
export const HASH_LABEL = "rollouts-pod-template-hash"
const API = "argoproj.io/v1alpha1"

export const hasRollouts = (c: ClusterSeed) => c.namespaces.some((n) => n.name === ROLLOUTS_NS)
const isKind = (kind: string) => (o: K8sObject) => o.kind === kind && o.apiVersion.startsWith("argoproj.io/")
export const isRollout = isKind("Rollout")
export const isAnalysisRun = isKind("AnalysisRun")
export const isExperiment = isKind("Experiment")
export const isAnalysisTemplate = (o: K8sObject) => isKind("AnalysisTemplate")(o) || isKind("ClusterAnalysisTemplate")(o)
export const isArgoRollouts = (o: K8sObject) => isRollout(o) || isAnalysisRun(o) || isExperiment(o)

export const hashOf = (rollout: K8sObject) => templateHash(rollout.spec.template)

/** A ReplicaSet of a Rollout's, as its controller makes one: named and labelled by its template's hash. */
export function rolloutReplicaSet(ctx: BuildCtx, ro: K8sObject, revision: number, replicas: number, ageMs: number): K8sObject {
  const hash = hashOf(ro)
  const labels = { ...ro.spec.template.metadata.labels, [HASH_LABEL]: hash }
  return {
    apiVersion: "apps/v1",
    kind: "ReplicaSet",
    metadata: meta(ctx, `${ro.metadata.name}-${hash}`, ro.metadata.namespace, ageMs, { labels, annotations: { [REVISION]: String(revision) }, ownerReferences: [ownerRef(ro)] }),
    spec: { replicas, selector: { matchLabels: { ...ro.spec.selector.matchLabels, [HASH_LABEL]: hash } }, template: { ...structuredClone(ro.spec.template), metadata: { ...ro.spec.template.metadata, labels } } },
    status: {},
  }
}

/** What an analysis's metrics measured, `ok` or not, a value of each at every interval. */
function results(metrics: K8sObject["spec"][], ok: boolean, taken: number, startedAt: string) {
  return metrics.map((m, i) => {
    const passes = ok || i > 0
    const n = passes ? taken : Math.min(taken, Number(m.failureLimit ?? 0) + 1)
    const measurements = Array.from({ length: n }, (_, j) => {
      const at = new Date(Date.parse(startedAt) + j * MIN).toISOString()
      const value = m.name === "latency-p95" ? 0.18 + j * 0.01 : passes ? 0.997 - j * 0.0005 : 0.913 - j * 0.004
      return { phase: passes ? "Successful" : "Failed", value: `[${value.toFixed(4)}]`, startedAt: at, finishedAt: at }
    })
    return { name: m.name, phase: passes ? "Successful" : "Failed", count: n, ...(passes ? { successful: n } : { failed: n }), measurements }
  })
}

export function analysisRun(ctx: BuildCtx, owner: K8sObject, name: string, template: K8sObject, labels: Record<string, string>, ageMs: number): K8sObject {
  return {
    apiVersion: API,
    kind: "AnalysisRun",
    metadata: meta(ctx, name, owner.metadata.namespace, ageMs, { labels, annotations: { [REVISION]: owner.metadata.annotations?.[REVISION] ?? "1" }, ownerReferences: [ownerRef(owner)] }),
    spec: { args: [{ name: "service", value: owner.metadata.name }], metrics: structuredClone(template.spec.metrics) },
    status: { phase: "Running", startedAt: ago(ageMs), runSummary: { count: template.spec.metrics.length }, dryRunSummary: {}, metricResults: [] },
  }
}

/** An analysis that ended: passed, or failed on its first metric. */
export function finishAnalysis(run: K8sObject, ok: boolean, completedAt: string) {
  const metrics: { name: string; count?: number; failureLimit?: number }[] = run.spec.metrics
  const metricResults = results(metrics, ok, 3, run.status!.startedAt)
  run.status = {
    ...run.status,
    phase: ok ? "Successful" : "Failed",
    ...(ok ? {} : { message: `Metric "${metrics[0].name}" assessed Failed due to failed (${Number(metrics[0].failureLimit ?? 0) + 1}) > failureLimit (${metrics[0].failureLimit ?? 0})` }),
    completedAt,
    metricResults,
    runSummary: { count: metrics.length, successful: metricResults.filter((m) => m.phase === "Successful").length, ...(ok ? {} : { failed: 1 }) },
  }
}

/** The share of a canary's pods on the new version at a step: the last weight set before it. */
export function weightAt(ro: K8sObject, index: number): number {
  const steps: { setWeight?: number }[] = ro.spec.strategy.canary?.steps ?? []
  if (index >= steps.length) return 100
  return steps.slice(0, index + 1).reduce((w, s) => s.setWeight ?? w, 0)
}

/** The Gateway API plugin, as Rollouts name it. */
export const GATEWAY_PLUGIN = "argoproj-labs/gatewayAPI"

/** Splits an HTTPRoute's traffic between a Rollout's two Services, as that plugin does. */
export function weighRoute(route: K8sObject, ro: K8sObject, weight: number) {
  const { stableService, canaryService } = ro.spec.strategy.canary
  for (const rule of route.spec.rules) {
    for (const b of rule.backendRefs) if (b.name === canaryService || b.name === stableService) b.weight = b.name === canaryService ? weight : 100 - weight
  }
}

export const abortMessage = (revision: string, why?: string) => `RolloutAborted: Rollout aborted update to revision ${revision}${why ? `: ${why}` : ""}`

/** Its replica counts, from the pods of its new and other ReplicaSets. */
export function countReplicas(ro: K8sObject, sets: { rs: K8sObject; pods: K8sObject[] }[]) {
  const s = ro.status!
  const sum = (of: (x: { rs: K8sObject; pods: K8sObject[] }) => number) => sets.reduce((n, x) => n + of(x), 0)
  for (const { rs, pods } of sets) workloadStatus(rs, pods)
  s.replicas = sum((x) => x.pods.length)
  s.readyReplicas = sum((x) => x.rs.status!.readyReplicas ?? 0)
  // A blue-green's are those users reach: the active version's alone.
  const active = s.blueGreen?.activeSelector
  s.availableReplicas = active ? sum((x) => (x.rs.metadata.labels?.[HASH_LABEL] === active ? (x.rs.status!.readyReplicas ?? 0) : 0)) : s.readyReplicas
  const updated = sets.find((x) => x.rs.metadata.labels?.[HASH_LABEL] === s.currentPodHash)?.pods.length ?? 0
  if (updated) s.updatedReplicas = updated
  else delete s.updatedReplicas
  s.HPAReplicas = s.replicas
}

/** A line of its controller's log about one of its objects. */
export function rolloutsLogLine(objects: K8sObject[], r: Rng, at: string): string {
  const mine = objects.filter(isArgoRollouts)
  const line = (msg: string, more = "") => `time="${at.replace(/\.\d+Z$/, "Z")}" level=info msg="${msg}"${more}`
  if (!mine.length) return line("Waiting for controller's informer caches to sync")
  const o = r.pick(mine)
  const about = ` ${o.kind.toLowerCase()}=${o.metadata.name}`
  const msgs = o.kind === "Rollout" ? ["Started syncing rollout", "No status changes. Skipping patch", "Reconciliation completed", "No TrafficRouting Reconcilers found"] : o.kind === "AnalysisRun" ? ["Started syncing Analysis at", "Reconciliation completed", "Skipping reconciliation: analysis complete"] : ["Started syncing Experiment at", "Reconciling template"]
  return line(r.pick(msgs), ` generation=${o.metadata.generation ?? 1} namespace=${o.metadata.namespace} resourceVersion=${o.metadata.resourceVersion}${about}`)
}

// ---------------------------------------------------------------- what runs where

const PROMETHEUS = "http://prometheus-operated.monitoring:9090"
const metric = (name: string, query: string, successCondition: string, failureLimit: number) => ({ name, interval: "1m", count: 3, failureLimit, successCondition, provider: { prometheus: { address: PROMETHEUS, query } } })

const SUCCESS_RATE = metric("success-rate", 'sum(rate(http_requests_total{service="{{args.service}}",status!~"5.."}[5m])) / sum(rate(http_requests_total{service="{{args.service}}"}[5m]))', "result[0] >= 0.95", 1)
const LATENCY = metric("latency-p95", 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{service="{{args.service}}"}[5m])))', "result[0] < 0.5", 1)

/** What a Rollout is doing when the demo starts. */
type State = "healthy" | "paused" | "aborted"

export function rolloutObjects(c: ClusterSeed, shared: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasRollouts(c)) return []
  // Its own random stream, so nothing seeded after it changes.
  const ctx = { ...shared, r: rng(`${c.name}/argo-rollouts`) }
  const prod = c.spec.environment === "production"
  const out: K8sObject[] = []
  const template = (ns: string | undefined, name: string, metrics: unknown[]): K8sObject => ({
    apiVersion: API,
    kind: ns ? "AnalysisTemplate" : "ClusterAnalysisTemplate",
    metadata: meta(ctx, name, ns, 60 * DAY),
    spec: { args: [{ name: "service" }], metrics },
  })
  out.push(template(undefined, "latency", [LATENCY]))

  const app = (ns: string, team: string, name: string, replicas: number, images: string[], strategy: Record<string, unknown>, state: State, stepIndex = 0) => {
    const quality = template(ns, `${name}-quality`, [SUCCESS_RATE, LATENCY])
    out.push(quality)
    const labels = workloadLabels(ns, { name, component: "api" }, team)
    const age = 40 * DAY
    const ro: K8sObject = {
      apiVersion: API,
      kind: "Rollout",
      metadata: meta(ctx, name, ns, age, { labels, annotations: { [REVISION]: String(images.length) }, generation: images.length }),
      spec: {
        replicas,
        revisionHistoryLimit: 5,
        selector: { matchLabels: { app: name } },
        template: {
          metadata: { labels },
          spec: { containers: [{ name, image: images[0], ports: [{ name: "http", containerPort: 8080 }], resources: { requests: { cpu: "100m", memory: "128Mi" }, limits: { memory: "128Mi" } } }] },
        },
        strategy,
      },
    }
    const canary = !!strategy.canary
    const steps = (strategy.canary as { steps?: unknown[] } | undefined)?.steps?.length
    // The versions it went through, the last on its way unless it is healthy.
    const sets = images.map((image, i) => {
      ro.spec.template.spec.containers[0].image = image
      const last = i === images.length - 1
      const stable = i === images.length - (state === "healthy" ? 1 : 2)
      const onNew = state !== "paused" ? 0 : canary ? Math.ceil((replicas * weightAt(ro, stepIndex)) / 100) : replicas
      const n = stable ? replicas - (canary && state === "paused" ? onNew : 0) : last ? onNew : 0
      const rsAge = last && state !== "healthy" ? 50 * MIN : (images.length - i) * 6 * DAY
      const rs = rolloutReplicaSet(ctx, ro, i + 1, n, rsAge)
      const pods = Array.from({ length: n }, () => makePod(ctx, rs, rs.spec.template, `${rs.metadata.name}-${ctx.r.hash(5)}`, "Running", rsAge - ctx.r.int(1, 5) * MIN))
      return { rs, pods, hash: hashOf(ro), stable }
    })
    const current = sets[sets.length - 1]
    const stable = sets.find((s) => s.stable)!
    ro.status = {
      observedGeneration: String(ro.metadata.generation),
      currentPodHash: current.hash,
      stableRS: stable.hash,
      selector: `app=${name}`,
      phase: state === "healthy" ? "Healthy" : state === "paused" ? "Paused" : "Degraded",
      ...(steps ? { currentStepIndex: state === "healthy" ? steps : state === "aborted" ? 0 : stepIndex } : {}),
      canary: canary && (strategy.canary as { trafficRouting?: unknown }).trafficRouting ? { weights: { canary: { weight: state === "paused" ? weightAt(ro, stepIndex) : 0, podTemplateHash: current.hash }, stable: { weight: state === "paused" ? 100 - weightAt(ro, stepIndex) : 100, podTemplateHash: stable.hash } } } : {},
      blueGreen: canary ? {} : { activeSelector: stable.hash, previewSelector: current.hash },
      conditions: [{ type: "Available", status: "True", reason: "AvailableReason", message: "Rollout has minimum availability", lastTransitionTime: ago(age), lastUpdateTime: ago(age) }],
    }
    if (state === "paused") {
      const reason = canary ? "CanaryPauseStep" : "BlueGreenPause"
      Object.assign(ro.status!, { message: reason, controllerPause: true, pauseConditions: [{ reason, startTime: ago(42 * MIN) }] })
    }
    // The run of each revision's analysis step that is still kept.
    if (canary) {
      const at = (strategy.canary as { steps: { analysis?: unknown }[] }).steps.findIndex((s) => s.analysis)
      sets.forEach((s, i) => {
        if (i === 0 || at < 0) return
        const last = i === sets.length - 1
        if (last && state === "paused" && stepIndex < at) return
        const ageMs = last && state !== "healthy" ? 46 * MIN : (sets.length - i) * 6 * DAY - HOUR
        const run = analysisRun(ctx, ro, `${name}-${s.hash}-${i + 1}-${at}`, quality, { app: name, "rollout-type": "Step", "step-index": String(at), [HASH_LABEL]: s.hash }, ageMs)
        run.metadata.annotations![REVISION] = String(i + 1)
        const ok = !(last && state === "aborted")
        finishAnalysis(run, ok, ago(ageMs - 3 * MIN))
        if (!ok) Object.assign(ro.status!, { abort: true, abortedAt: ago(ageMs - 3 * MIN), message: abortMessage(String(i + 1), `Step-based analysis phase error/failed: ${run.status!.message}`) })
        out.push(run)
      })
    }
    countReplicas(ro, sets)
    out.push(ro, ...sets.flatMap((s) => [s.rs, ...s.pods]))
    if (!canary) {
      const pin = (svc: K8sObject, hash: string) => ({ ...svc, spec: { ...svc.spec, selector: { app: name, [HASH_LABEL]: hash } } })
      out.push(pin(makeService(ctx, ns, name, 8080, labels, age), stable.hash), pin(makeService(ctx, ns, `${name}-preview`, 8080, labels, age), current.hash))
    } else out.push(makeService(ctx, ns, name, 8080, labels, age))
    return { ro, quality }
  }

  const img = (name: string, tag: string) => `ghcr.io/acme/${name}:${tag}`
  const analysis = (name: string) => ({ analysis: { templates: [{ templateName: `${name}-quality` }], args: [{ name: "service", value: name }] } })
  const namespaces = new Set(c.namespaces.map((n) => n.name))
  if (namespaces.has("storefront")) {
    const name = "recommendations"
    const steps = [{ setWeight: 20 }, { pause: { duration: "10m" } }, analysis(name), { setWeight: 50 }, { pause: {} }, { setWeight: 80 }, { pause: { duration: "10m" } }]
    const { ro, quality } = app("storefront", "team-storefront", name, prod ? 5 : 3, [img(name, "1.8.0"), img(name, "1.8.1"), img(name, "1.9.0")], { canary: { maxSurge: "25%", maxUnavailable: 0, ...(prod ? { stableService: name, canaryService: `${name}-canary`, trafficRouting: { plugins: { [GATEWAY_PLUGIN]: { httpRoute: name, namespace: "storefront" } } } } : {}), steps } }, prod ? "paused" : "aborted", 4)
    if (prod) {
      out.push(makeService(ctx, "storefront", `${name}-canary`, 8080, ro.metadata.labels!, 40 * DAY))
      // Its path of the shop's host, on the shop's Gateway: what its controller sets the weights on.
      const shop = objs.find((o) => o.kind === "HTTPRoute" && o.metadata.namespace === "storefront" && o.metadata.name === "storefront-web")
      if (shop) {
        const route: K8sObject = {
          ...structuredClone(shop),
          metadata: meta(ctx, name, "storefront", 40 * DAY, { labels: ro.metadata.labels }),
          spec: { ...structuredClone(shop.spec), rules: [{ matches: [{ path: { type: "PathPrefix", value: "/api/recommendations" } }], backendRefs: [name, `${name}-canary`].map((s) => ({ group: "", kind: "Service", name: s, port: 80, weight: 0 })) }] },
        }
        weighRoute(route, ro, ro.status!.canary.weights.canary.weight)
        out.push(route)
      }
    } else {
      // Someone compared the two before, by hand.
      const experiment: K8sObject = {
        apiVersion: API,
        kind: "Experiment",
        metadata: meta(ctx, "recommendations-ranking", "storefront", 3 * DAY),
        spec: {
          duration: "30m",
          templates: ["1.8.1", "1.9.0"].map((tag, i) => ({ name: i ? "candidate" : "baseline", replicas: 1, selector: { matchLabels: { app: name, side: i ? "candidate" : "baseline" } }, template: { metadata: { labels: { app: name, side: i ? "candidate" : "baseline" } }, spec: { containers: [{ name, image: img(name, tag) }] } } })),
          analyses: [{ name: "quality", templateName: quality.metadata.name }],
        },
      }
      const run = analysisRun(ctx, experiment, "recommendations-ranking-quality", quality, {}, 3 * DAY)
      finishAnalysis(run, true, ago(3 * DAY - 3 * MIN))
      experiment.status = {
        phase: "Successful",
        availableAt: ago(3 * DAY - MIN),
        templateStatuses: ["baseline", "candidate"].map((t) => ({ name: t, status: "Successful", replicas: 0, updatedReplicas: 0, readyReplicas: 0, availableReplicas: 0 })),
        analysisRuns: [{ name: "quality", analysisRun: run.metadata.name, phase: "Successful" }],
      }
      out.push(experiment, run)
    }
  }
  if (namespaces.has("payments")) app("payments", "team-payments", "fraud-check", 2, [img("fraud-check", "4.2.0"), img("fraud-check", "4.3.0")], { blueGreen: { activeService: "fraud-check", previewService: "fraud-check-preview", autoPromotionEnabled: false, scaleDownDelaySeconds: 30 } }, prod ? "paused" : "healthy")
  if (namespaces.has("search")) app("search", "team-search", "suggest", prod ? 4 : 2, [img("suggest", "0.21.3"), img("suggest", "0.22.0")], { canary: { steps: [{ setWeight: 25 }, analysis("suggest"), { setWeight: 50 }, { pause: { duration: "5m" } }] } }, "healthy")
  return out
}
