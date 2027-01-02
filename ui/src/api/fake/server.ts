// An in-memory, multi-cluster Kubernetes API that behaves like the real IDP
// backend: it fans lists out across clusters, enforces AccessPolicies, rejects
// invalid writes, and runs tiny "controllers" so scaling, restarting, deleting
// pods and syncing Argo CD applications visibly change the fleet.

import { parseAllDocuments } from "yaml"
import { listMetadataOnly, metadataOnly } from "../client"
import { HUB_CLUSTER, IDP_GROUP, LOCAL_MODE, type AccessPolicy } from "../idp"
import { FAKE_LICENSES } from "./licenses"
import { ApiError, WHOLE, type ClusterCandidate, type ClusterError, type ClusterObject, type K8sObject, type License, type ListQuery, type ListResult, type LogStreamHandlers, type MetricsCandidate, type ObjectRef, type PortForward, type PortForwardTarget, type PromMatrix, type RangeQuery, type ResourceType, type SealingController, type TableColumn, type Updates, type User, type WatchHandlers, type WatchTarget } from "../types"
import { can, effectiveAccess, glob, unconfiguredAccess, type EffectiveAccess } from "@/lib/access"
import { displayStatus, matchesLabelSelector, parseApiVersion } from "@/lib/k8s"
import { defaultSource, metricsSources, SOURCE_NAME } from "@/lib/metricsSource"
import { parseQuantity } from "@/lib/quantity"
import { validateProfile } from "@/lib/profile"
import { validateTheme } from "@/lib/theme"
import { fakeExec } from "./exec"
import { cantUnseal, isSealedSecret, looksSealed, notManaged, SEALING_CERTIFICATE, syncedStatus, unsealed } from "./seed/sealedSecrets"
import { isKarpenter, isNodeClaim, isNodeClass, isNodePool, nodeClassStatus, nodePoolStatus, pastNodes, POOL_LABEL } from "./seed/karpenter"
import { classesOf, isProviderClass, mountFault, podStatuses, syncedSecrets } from "./seed/secretsstore"
import { isArgo } from "./argoLogs"
import { fluxControllerOf, isFlux } from "./fluxLogs"
import { fakeLogs, logLine } from "./logs"
import {
  isPodReady,
  makeDeploymentChain,
  makeEvent,
  makePod,
  makePvc,
  makeReplicaSet,
  makeWorkload,
  meta,
  ownerRef,
  podStateForReplica,
  setPodState,
  templateHash,
  workloadStatus,
  type BuildCtx,
  type PodState,
} from "./objects"
import { ago, rng, uid, type Rng } from "./rand"
import { tableCells, tableColumns } from "./printers"
import { PACKAGES_GROUP } from "../queryKeys"
import { BUILTIN_TYPES, METRICS_GROUP, PACKAGE_TYPE } from "./registry"
import { clusterServices, clusterStatus, instanceTemplate, instanceVolumes, isCnpg } from "./seed/cnpg"
import { backupSpec, finished, invalidSchedule, isVelero, mountedVolumes, repositoryName, repositorySpec, takesNamespace, unavailable, volumeCopy, type MountedVolume } from "./seed/velero"
import {
  authStatus,
  burstAt,
  cloudEventSourceStatus,
  demandAt,
  hpaNameOf,
  httpScaledObjectChild,
  httpScaledObjectStatus,
  interceptorRouteStatus,
  isKeda,
  isKedaEventing,
  isKedaHttp,
  isKedaPaused,
  kedaHpa,
  kedaJob,
  KEDA_NS,
  metricName,
  PAUSED_SINCE,
  pausedCount,
  scaledJobStatus,
  scaledObjectStatus,
  thresholdOf,
  triggersOf,
  type KedaState,
} from "./seed/keda"
import { instanceSuffix, isPgo, pgoBackupJob, pgoInstance, pgoLabel, pgoPgbouncer, pgoServices, pgUpgradeConditions, postgresClusterStatus } from "./seed/crunchy"
import {
  asyncDone,
  asyncFailed,
  asyncOngoing,
  available,
  compose,
  compositeStatus,
  COMPOSITE_LABEL,
  createFailure,
  createMs,
  creating,
  eventSource,
  isComposite,
  isManaged,
  isPackage,
  observe,
  PAUSED,
  paused,
  resolveReferences,
  resourceRef,
  selectComposition,
  since,
  synced,
  syncError,
  xrdCrd,
  xrdStatus,
} from "./seed/crossplane"
import { FLEET } from "./seed/fleet"
import { isStrimzi, kafkaOf, settleStrimzi, TOPIC_GROUPS, TOPIC_RATE, touchedBy } from "./seed/strimzi"
import { checkTarget, claimBackup, claimVolume, finishBackup, isLonghorn, LONGHORN_CLASS, LONGHORN_NS, longhornDenial, makeBackupVolume, makeVolume, noteBackups, settleNodes, settleVolume, takeSnapshot } from "./seed/longhorn"
import { CAPI_NS, clusterApiDenial, isClusterApi, settleWorkloadCluster } from "./seed/clusterapi"
import { brokerStatus, defaultKnative, generationOf, isBroker, isKnative, isKnativeService, isMissingImage, isOfTemplate, isRevision, isTrigger, knativeDenial, knativeServiceStatus, makeRevision, partsOf, revisionDeployment, revisionsOf, revisionStatus, triggerStatus } from "./seed/knative"
import { addressPoolStatus, allocate, applyAllocation, FROM_POOL, isAddressPool, isMetallb, METALLB_NS, metallbDenial, poolSize, serviceStatuses, sessionStates } from "./seed/metallb"
import { copiesOf, csvStatus, installPlan, isCopiedCsv, isCsv, isInstallPlan, isOlm, isOlmSubscription, resolveSubscription, subscriptionStatus, succeeded } from "./seed/olm"
import { defaultRoute, isMachine, isMachineConfigPool, isMachineSet, isOpenShiftRoute, join, machineConfigPoolStatus, MACHINE_NS, machineSetStatus, machinesOf, makeMachine, nodeOfMachine, provision, routeStatus } from "./seed/openshift"
import { AUDIT_MS, auditStatus, constraintCrd, gatekeeperDenial, gatekeeperPods, isConstraint, isConstraintTemplate, templateStatus } from "./seed/gatekeeper"
import { advance as advanceSteps, endStep, isArgoWorkflows, isWorkflow, isWorkflowOver, refuseWorkflow, specOf, stepPod, stepTakes } from "./seed/argoWorkflows"
import { cancelTask, endTask, isOver, isPipelineRun, isTaskRun, isTekton, missingTask, nextOf, noteTasks, refuse, running, setRun, startTask } from "./seed/tekton"
import { abortMessage, analysisRun, countReplicas, finishAnalysis, HASH_LABEL, GATEWAY_PLUGIN, hashOf, isAnalysisRun, isArgoRollouts, isExperiment, isRollout, REVISION, rolloutReplicaSet, weighRoute, weightAt } from "./seed/rollouts"
import { blockedEvent, evaluate, EVALUATED_KINDS, isKyvernoPolicy, KYVERNO_NS, policyReport, policyStatus, violationEvent } from "./seed/kyverno"
import { generateFleet } from "./seed/generate"
import { isScanned, isTrivyReport, TRIVY_NS, trivyReports } from "./seed/trivy"
import { githubClosedBetween } from "./seed/github"
import { collectorStatus, defaultCollector, defaultInstrumentation, flowsOf, injectOtel, isCollector, isOtel, isWorkloadOf, madeFor, type Signal } from "./seed/opentelemetry"
import { bindMonitoring, isGrafanaOperator, isMonitoringConfig, isMonitoringServer, serverStatus, syncGrafana } from "./seed/monitoring"
import { PERSONAS } from "./seed/users"
import { isOpenShiftMonitoring, metricsCandidates, OPENSHIFT_MONITORING, OPENSHIFT_QUERIER } from "./setup"

const idpManifests = import.meta.glob("../../seed/**/*.yaml", { query: "?raw", import: "default", eager: true }) as Record<string, string>

// ------------------------------------------------------------------ config

export interface FakeBackendConfig {
  /** Milliseconds per request. `Infinity` never resolves (loading states). */
  latency: number
  /** Fail every request with this error (error states). */
  fail?: { status: number; message: string }
  /** API groups whose CRDs no cluster serves, as if the tool were never installed (e.g. `argoproj.io`). */
  uninstalled?: string[]
  /** The hub holds no `Cluster` yet, as right after an install: the UI onboards. */
  noClusters?: boolean
  /** Clusters that don't answer (`edge-ap-south-1`): every cluster does unless a story says so. */
  unreachable?: string[]
  /**
   * How many clusters the installation reaches, the hub's own included, as
   * on the free allowance (2). Unset, nothing is limited: the fake's fleet is
   * past any allowance.
   */
  clusterLimit?: number
  /** What the check for a newer version found: by default, nothing (checks off). */
  updates?: Updates
}

const config: FakeBackendConfig = { latency: 180 }

export function configureFakeBackend(c: Partial<FakeBackendConfig>) {
  config.latency = c.latency ?? 180
  config.fail = c.fail
  config.uninstalled = c.uninstalled
  config.noClusters = c.noClusters
  config.unreachable = c.unreachable
  config.clusterLimit = c.clusterLimit
  config.updates = c.updates
  // A fleet seeded the other way round is another fleet.
  const unreachable = [...new Set(c.unreachable)].sort().join()
  if (db && (db.noClusters !== !!c.noClusters || [...db.unreachable].sort().join() !== unreachable)) db = undefined
}

let currentUser: User = PERSONAS[0]

export function setFakeUser(user: User) {
  currentUser = user
}

// ------------------------------------------------------------------ store

type Store = Map<string, K8sObject>

interface Db {
  stores: Map<string, Store>
  unreachable: Set<string>
  scheduled: { at: number; run: () => void }[]
  r: Rng
  /** What lists returned, by the resourceVersion that names it: where watches start. */
  snapshots: Map<string, Map<string, string>>
  snapshotSeq: number
  /**
   * The IDP's built-ins (its Pages, views, forms, Profiles, Themes), by
   * `keyOf`. Like the real backend, the fake serves them on the hub under
   * whatever the hub holds: a hub object of the same name replaces one.
   */
  builtIns: Map<string, K8sObject>
  /** Seeded without the hub's `Cluster`s (`FakeBackendConfig.noClusters`). */
  noClusters: boolean
  /** Pods deleted since seeding, as Prometheus still has them: what they ran, and until when (Unix seconds). */
  gonePods: { cluster: string; pod: K8sObject; until: number }[]
}

let db: Db | undefined

const keyOf = (group: string, resource: string, ns: string | undefined, name: string) => `${group}/${resource}/${ns ?? ""}/${name}`

function seed(): Db {
  const unreachable = new Set(config.unreachable)
  const generated = generateFleet(unreachable)
  const d: Db = { stores: new Map(), unreachable, scheduled: [], r: rng("server"), snapshots: new Map(), snapshotSeq: 0, builtIns: new Map(), noClusters: !!config.noClusters, gonePods: [] }
  db = d
  for (const c of FLEET) d.stores.set(c.name, new Map())
  for (const [cluster, objects] of generated) {
    // CRDs first so their types resolve.
    const sorted = [...objects].sort((a, b) => Number(b.kind === "CustomResourceDefinition") - Number(a.kind === "CustomResourceDefinition"))
    for (const obj of sorted) {
      if (d.noClusters && isIdpCluster(obj)) continue
      put(cluster, obj)
    }
  }
  // The hub's AccessPolicies are its own, as an install creates them; the rest is built in.
  for (const text of Object.values(idpManifests)) {
    for (const doc of parseAllDocuments(text)) {
      const obj = doc.toJS() as K8sObject | null
      if (!obj?.kind) continue
      if (obj.kind === "AccessPolicy") {
        obj.metadata.uid ??= uid(d.r)
        obj.metadata.resourceVersion ??= "1"
        obj.metadata.generation ??= 1
        obj.metadata.creationTimestamp ??= ago(30 * 86_400_000)
        put(HUB_CLUSTER, obj)
        continue
      }
      const t = typeOfKind(HUB_CLUSTER, obj.apiVersion, obj.kind)
      const key = keyOf(t.group, t.resource, undefined, obj.metadata.name)
      if (d.builtIns.has(key)) throw new Error(`built-in ${obj.kind} ${obj.metadata.name}: defined twice`)
      d.builtIns.set(key, obj)
    }
  }
  // By name, as the server lists them: which file one is in says nothing.
  d.builtIns = new Map([...d.builtIns].sort(([, a], [, b]) => (a.metadata.name < b.metadata.name ? -1 : 1)))
  return d
}

function getDb(): Db {
  return db ?? seed()
}

/** Discards every change and re-seeds the fleet. */
export function resetFakeBackend() {
  db = undefined
}

function store(cluster: string): Store {
  const s = getDb().stores.get(cluster)
  if (!s) throw new ApiError(404, "NotFound", `cluster "${cluster}" is not registered with the portal`)
  if (getDb().unreachable.has(cluster)) {
    const c = FLEET.find((x) => x.name === cluster)
    throw new ApiError(503, "ServiceUnavailable", `cluster ${cluster} is unreachable: Get "${c?.spec.server ?? cluster}/api": dial tcp: i/o timeout`)
  }
  return s
}

/** The types `cluster` serves. `stored` includes the `uninstalled` ones, which the seed still holds. */
function typesFor(cluster: string, stored = false): ResourceType[] {
  const crds = [...(getDb().stores.get(cluster)?.values() ?? [])].filter((o) => o.kind === "CustomResourceDefinition" && (stored || !config.uninstalled?.includes(o.spec.group)))
  return [
    ...BUILTIN_TYPES,
    // Served by OLM itself, where it is.
    ...(crds.some((c) => c.spec.group === "operators.coreos.com" && c.spec.names.kind === "Subscription") ? [PACKAGE_TYPE] : []),
    ...crds.map<ResourceType>((c) => {
      const v = c.spec.versions.find((x: { storage: boolean }) => x.storage) ?? c.spec.versions[0]
      return {
        group: c.spec.group,
        version: v.name,
        resource: c.spec.names.plural,
        kind: c.spec.names.kind,
        namespaced: c.spec.scope === "Namespaced",
        shortNames: c.spec.names.shortNames,
        categories: c.spec.names.categories,
        printerColumns: v.additionalPrinterColumns,
        builtin: false,
      }
    }),
  ]
}

function typeOf(cluster: string, group: string, resource: string): ResourceType {
  const t = typesFor(cluster).find((x) => x.group === group && x.resource === resource)
  if (!t) throw new ApiError(404, "NotFound", `the server doesn't have a resource type "${group ? `${resource}.${group}` : resource}" in cluster ${cluster}`)
  return t
}

function typeOfKind(cluster: string, apiVersion: string, kind: string, stored = false): ResourceType {
  const { group } = parseApiVersion(apiVersion)
  const t = typesFor(cluster, stored).find((x) => x.group === group && x.kind === kind)
  if (!t) throw new ApiError(404, "NotFound", `no matches for kind "${kind}" in version "${apiVersion}" in cluster ${cluster}`)
  return t
}

function put(cluster: string, obj: K8sObject) {
  const t = typeOfKind(cluster, obj.apiVersion, obj.kind, true)
  getDb().stores.get(cluster)!.set(keyOf(t.group, t.resource, t.namespaced ? obj.metadata.namespace : undefined, obj.metadata.name), obj)
}

function drop(cluster: string, obj: K8sObject) {
  if (obj.kind === "Pod" && obj.apiVersion === "v1" && obj.status?.phase === "Running") getDb().gonePods.push({ cluster, pod: obj, until: Date.now() / 1000 })
  // The Secrets Store driver's statuses of it go too.
  if (obj.kind === "Pod" && obj.apiVersion === "v1" && classesOf(obj).length) {
    for (const s of all(cluster, "SecretProviderClassPodStatus", obj.metadata.namespace)) if (s.metadata.ownerReferences?.[0]?.uid === obj.metadata.uid) drop(cluster, s)
  }
  const t = typeOfKind(cluster, obj.apiVersion, obj.kind, true)
  getDb().stores.get(cluster)!.delete(keyOf(t.group, t.resource, t.namespaced ? obj.metadata.namespace : undefined, obj.metadata.name))
}

function all(cluster: string, kind?: string, ns?: string): K8sObject[] {
  return [...(getDb().stores.get(cluster)?.values() ?? [])].filter((o) => (!kind || o.kind === kind) && (!ns || o.metadata.namespace === ns))
}

/** Kubernetes' own Services: Knative has a kind of that name too. */
const coreServices = (cluster: string, ns?: string) => all(cluster, "Service", ns).filter((o) => o.apiVersion === "v1")

// ------------------------------------------------------------------ access

function access(): EffectiveAccess {
  const policies = all(HUB_CLUSTER, "AccessPolicy") as AccessPolicy[]
  // No AccessPolicies at all: nothing is hidden, RBAC (here, nothing) alone answers.
  if (!policies.length) return unconfiguredAccess(currentUser)
  return effectiveAccess(currentUser, policies)
}

// ------------------------------------------------------------------ built-ins

/** The built-in `t`/`name` the fake serves on `cluster`, if any. */
function builtInOf(cluster: string, t: ResourceType, name: string): K8sObject | undefined {
  if (cluster !== HUB_CLUSTER || t.group !== IDP_GROUP) return undefined
  return getDb().builtIns.get(keyOf(t.group, t.resource, undefined, name))
}

/** A built-in the hub holds no copy of: served as the one the IDP ships with. */
function isOriginal(cluster: string, t: ResourceType, name: string): boolean {
  return !!builtInOf(cluster, t, name) && !store(cluster).has(keyOf(t.group, t.resource, undefined, name))
}

/** A change to a built-in, as the hub copy it creates: without the server's fields. */
function customization(obj: K8sObject): K8sObject {
  const out = stripClientFields(obj)
  const { resourceVersion: _rv, uid: _uid, creationTimestamp: _ct, generation: _g, ...metadata } = out.metadata
  void _rv, void _uid, void _ct, void _g
  return { ...out, metadata }
}

function refusedDelete(t: ResourceType, name: string): ApiError {
  return new ApiError(405, "MethodNotAllowed", `${t.kind} "${name}" ships with Kubernetic and can't be deleted. Editing it saves a customized copy on the hub; deleting that brings this one back.`)
}

function authorize(a: EffectiveAccess, verb: Parameters<typeof can>[1], cluster: string, t: ResourceType, namespace?: string) {
  if (!can(a, verb, { cluster, group: t.group, resource: t.resource, namespace, namespaced: t.namespaced })) {
    const what = t.group ? `${t.resource}.${t.group}` : t.resource
    throw new ApiError(
      403,
      "Forbidden",
      `${what} is forbidden: User "${currentUser.email}" cannot ${verb} resource "${t.resource}" in API group "${t.group}"${namespace ? ` in the namespace "${namespace}"` : ""} in cluster ${cluster}`,
    )
  }
}

// ------------------------------------------------------------------ controllers

function ctxFor(cluster: string): BuildCtx {
  const nodes = all(cluster, "Node")
    .filter((n) => n.status.conditions.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True"))
    .map((n) => n.metadata.name)
  const sc = all(cluster, "StorageClass")[0]?.metadata.name ?? "standard"
  return { cluster, r: getDb().r, nodes, storageClass: sc }
}

function ownedBy(cluster: string, kind: string, owner: K8sObject): K8sObject[] {
  return all(cluster, kind, owner.metadata.namespace).filter((o) => o.metadata.ownerReferences?.some((r) => r.uid === owner.metadata.uid))
}

function schedule(ms: number, run: () => void) {
  getDb().scheduled.push({ at: Date.now() + ms, run })
}

function tick() {
  const d = getDb()
  const now = Date.now()
  const due = d.scheduled.filter((s) => s.at <= now)
  if (!due.length) return
  d.scheduled = d.scheduled.filter((s) => s.at > now)
  for (const s of due) s.run()
  for (const cluster of d.stores.keys()) refreshStatuses(cluster)
}

function podsOfWorkload(cluster: string, w: K8sObject): K8sObject[] {
  if (w.kind === "Deployment") return ownedBy(cluster, "ReplicaSet", w).flatMap((rs) => ownedBy(cluster, "Pod", rs))
  return ownedBy(cluster, "Pod", w)
}

function refreshStatuses(cluster: string) {
  for (const w of all(cluster).filter((o) => ["Deployment", "StatefulSet", "DaemonSet"].includes(o.kind))) {
    workloadStatus(w, podsOfWorkload(cluster, w))
    if (w.kind === "Deployment") for (const rs of ownedBy(cluster, "ReplicaSet", w)) workloadStatus(rs, ownedBy(cluster, "Pod", rs))
  }
  for (const c of all(cluster, "Cluster").filter(isCnpg)) {
    const before = JSON.stringify(c.status)
    c.status = clusterStatus(c, ownedBy(cluster, "Pod", c))
    if (JSON.stringify(c.status) !== before) bump(c)
  }
  for (const pg of all(cluster, "PostgresCluster").filter(isPgo)) {
    const before = JSON.stringify(pg.status)
    pg.status = postgresClusterStatus(pg, ownedBy(cluster, "StatefulSet", pg), ownedBy(cluster, "Deployment", pg).find((d) => d.metadata.name === `${pg.metadata.name}-pgbouncer`))
    if (JSON.stringify(pg.status) !== before) bump(pg)
  }
  for (const s of all(cluster).filter(isMonitoringServer)) {
    const sts = ownedBy(cluster, "StatefulSet", s)[0]
    const before = JSON.stringify(s.status)
    s.status = serverStatus(s, sts, sts ? ownedBy(cluster, "Pod", sts) : [], new Date().toISOString())
    if (JSON.stringify(s.status) !== before) bump(s)
  }
  for (const ro of all(cluster, "Rollout").filter(isRollout)) refreshRollout(cluster, ro)
  for (const cr of all(cluster, "OpenTelemetryCollector").filter((o) => isCollector(o) && o.status && o.spec.managementState !== "unmanaged")) {
    const w = all(cluster, undefined, cr.metadata.namespace).find((o) => isWorkloadOf(cr, o))
    const before = JSON.stringify(cr.status)
    cr.status = collectorStatus(cr, w ? podsOfWorkload(cluster, w) : [])
    if (JSON.stringify(cr.status) !== before) bump(cr)
  }
  // Prometheus Operator watches Secrets too, including those External Secrets writes.
  rebindMonitoring(cluster)
}

// ------------------------------------------------------------------ Secrets Store CSI Driver

const providerClasses = (cluster: string, ns?: string) => all(cluster, "SecretProviderClass", ns).filter(isProviderClass)

/**
 * The kubelet asks the driver for a pod's secrets before it starts any of its
 * containers: whether they are mounted. The driver then writes a status for
 * each class, and the Secrets the class keeps.
 */
function mountSecrets(cluster: string, pod: K8sObject): boolean {
  if (!classesOf(pod).length) return true
  const ctx = ctxFor(cluster)
  const classes = providerClasses(cluster, pod.metadata.namespace)
  const fault = mountFault(pod, classes)
  if (fault) {
    put(cluster, makeEvent(ctx, pod, "Warning", "FailedMount", fault, { ageMs: 0 }))
    return false
  }
  for (const s of podStatuses(ctx, pod, classes, 0)) put(cluster, s)
  for (const s of syncedSecrets(ctx, pod, classes, 0)) if (!all(cluster, "Secret", s.metadata.namespace).some((x) => x.metadata.name === s.metadata.name)) put(cluster, s)
  return true
}

/** Pods that wait for a class start once it can be mounted: the kubelet keeps trying. */
function retryMounts(cluster: string, cls: K8sObject) {
  schedule(2000, () => {
    for (const p of all(cluster, "Pod", cls.metadata.namespace)) {
      if (p.status?.phase !== "Pending" || !p.spec.nodeName || !classesOf(p).includes(cls.metadata.name) || !mountSecrets(cluster, p)) continue
      setPodState(ctxFor(cluster).r, p, "Running")
      bump(p)
    }
    refreshStatuses(cluster)
  })
}

/** The driver's own counters, as `increase()` over the step reads them: failed mounts by why, and mounted pods whose secrets it read again, none of which failed. */
function fakeSecretsStore(cluster: string, q: RangeQuery): PromMatrix {
  const classes = providerClasses(cluster)
  if (!classes.length) return { resultType: "matrix", result: [] }
  if (q.query.includes("node_publish_error_total")) {
    const waiting = all(cluster, "Pod").filter((p) => p.status?.phase === "Pending" && mountFault(p, classes))
    // Not there until one first fails.
    if (!waiting.length) return { resultType: "matrix", result: [] }
    // The kubelet tries again every two minutes or so.
    const failed = (t: number) => waiting.filter((p) => Date.parse(p.metadata.creationTimestamp!) / 1000 <= t).length * Math.max(1, Math.round(q.step / 122))
    return { resultType: "matrix", result: seriesOf(q, q.query.includes("by (") ? { error_type: "GRPCProviderError" } : {}, failed) }
  }
  if (q.query.includes("rotation_reconcile_error_total")) return { resultType: "matrix", result: [] }
  const mounted = all(cluster, "SecretProviderClassPodStatus").length
  return { resultType: "matrix", result: seriesOf(q, { provider: classes[0].spec?.provider ?? "" }, () => mounted * Math.max(1, Math.round(q.step / 122))) }
}

function startPod(cluster: string, owner: K8sObject, template: K8sObject["spec"], name: string, finalState: PodState, node?: string) {
  const ctx = ctxFor(cluster)
  const blocked = finalState === "Unschedulable" || finalState === "UnboundPVC"
  const pod = makePod(ctx, owner, template, name, blocked ? finalState : "ContainerCreating", 0)
  if (node) pod.spec.nodeName = node
  injectOtel(pod, all(cluster, undefined, pod.metadata.namespace))
  put(cluster, pod)
  put(cluster, makeEvent(ctx, pod, "Normal", "Scheduled", `Successfully assigned ${pod.metadata.namespace}/${name} to ${pod.spec.nodeName ?? "?"}`, { ageMs: 0, source: "default-scheduler" }))
  if (!blocked) {
    schedule(1800 + ctx.r.int(0, 2500), () => {
      const live = all(cluster, "Pod", pod.metadata.namespace).find((p) => p.metadata.uid === pod.metadata.uid)
      if (!live || !mountSecrets(cluster, live)) return
      setPodState(ctx.r, live, finalState)
      bump(live)
      put(cluster, makeEvent(ctx, live, finalState === "Running" ? "Normal" : "Warning", finalState === "Running" ? "Started" : "BackOff", finalState === "Running" ? `Started container ${live.spec.containers[0].name}` : `Back-off restarting failed container ${live.spec.containers[0].name}`, { ageMs: 0 }))
    })
  }
}

/** The Job controller, for a Job created (a CronJob's "Run now"): one pod, run to completion. */
function runJob(cluster: string, job: K8sObject) {
  const ctx = ctxFor(cluster)
  const ids = { "batch.kubernetes.io/controller-uid": job.metadata.uid!, "batch.kubernetes.io/job-name": job.metadata.name }
  job.metadata.labels = { ...job.metadata.labels, ...ids }
  job.spec = { completions: 1, parallelism: 1, backoffLimit: 6, ...job.spec, selector: { matchLabels: { "batch.kubernetes.io/controller-uid": job.metadata.uid } } }
  job.spec.template = { ...job.spec.template, metadata: { ...job.spec.template?.metadata, labels: { ...job.spec.template?.metadata?.labels, ...ids } } }
  job.status = { startTime: job.metadata.creationTimestamp, active: 1 }
  const pod = makePod(ctx, job, job.spec.template, `${job.metadata.name}-${ctx.r.hash(5)}`, "ContainerCreating", 0)
  pod.spec.restartPolicy = job.spec.template.spec?.restartPolicy ?? "Never"
  put(cluster, pod)
  put(cluster, makeEvent(ctx, job, "Normal", "SuccessfulCreate", `Created pod: ${pod.metadata.name}`, { ageMs: 0, source: "job-controller" }))
  const live = () => all(cluster, "Pod", pod.metadata.namespace).find((p) => p.metadata.uid === pod.metadata.uid)
  schedule(2000, () => {
    const p = live()
    if (!p) return
    setPodState(ctx.r, p, "Running")
    p.status.containerStatuses.forEach((s: { restartCount: number; lastState?: unknown }) => ((s.restartCount = 0), delete s.lastState))
    bump(p)
  })
  schedule(6000 + ctx.r.int(0, 4000), () => {
    const p = live()
    const j = liveOf(cluster, job)
    if (!p || !j) return
    const finishedAt = new Date().toISOString()
    p.status.phase = "Succeeded"
    p.status.conditions = p.status.conditions.map((c: { type: string }) => (c.type === "Ready" || c.type === "ContainersReady" ? { ...c, status: "False", reason: "PodCompleted" } : c))
    p.status.containerStatuses = p.status.containerStatuses.map((s: { state: { running?: { startedAt: string } } }) => ({ ...s, ready: false, started: false, state: { terminated: { exitCode: 0, reason: "Completed", startedAt: s.state.running?.startedAt, finishedAt } } }))
    bump(p)
    j.status = { startTime: j.status?.startTime, completionTime: finishedAt, succeeded: 1, conditions: [{ type: "Complete", status: "True", lastTransitionTime: finishedAt }] }
    bump(j)
    put(cluster, makeEvent(ctx, j, "Normal", "Completed", "Job completed", { ageMs: 0, source: "job-controller" }))
  })
}

function reconcileDeployment(cluster: string, d: K8sObject) {
  const ctx = ctxFor(cluster)
  const hash = templateHash(d.spec.template)
  const sets = ownedBy(cluster, "ReplicaSet", d)
  let rs = sets.find((x) => x.metadata.labels?.["pod-template-hash"] === hash)
  const want = Number(d.spec.replicas ?? 1)
  const fault = d.metadata.annotations?.["fake.kubernetic.com/fault"]
  if (!rs) {
    const revision = String(Math.max(0, ...sets.map((s) => Number(s.metadata.annotations?.["deployment.kubernetes.io/revision"] ?? 0))) + 1)
    rs = makeReplicaSet(ctx, d, hash, want, 0)
    rs.metadata.annotations!["deployment.kubernetes.io/revision"] = revision
    d.metadata.annotations = { ...d.metadata.annotations, "deployment.kubernetes.io/revision": revision }
    put(cluster, rs)
    put(cluster, makeEvent(ctx, d, "Normal", "ScalingReplicaSet", `Scaled up replica set ${rs.metadata.name} from 0 to ${want}`, { ageMs: 0, source: "deployment-controller" }))
  }
  for (const old of sets.filter((s) => s !== rs && (s.spec.replicas ?? 0) > 0)) {
    for (const p of ownedBy(cluster, "Pod", old)) drop(cluster, p)
    put(cluster, makeEvent(ctx, d, "Normal", "ScalingReplicaSet", `Scaled down replica set ${old.metadata.name} from ${old.spec.replicas} to 0`, { ageMs: 0, source: "deployment-controller" }))
    old.spec.replicas = 0
    workloadStatus(old, [])
  }
  const before = rs.spec.replicas
  rs.spec.replicas = want
  const pods = ownedBy(cluster, "Pod", rs)
  for (const p of pods.slice(want)) drop(cluster, p)
  for (let i = pods.length; i < want; i++) startPod(cluster, rs, rs.spec.template, `${rs.metadata.name}-${ctx.r.hash(5)}`, podStateForReplica(fault, i, want))
  if (before !== want && pods.length) {
    put(cluster, makeEvent(ctx, d, "Normal", "ScalingReplicaSet", `Scaled ${want > before ? "up" : "down"} replica set ${rs.metadata.name} from ${before} to ${want}`, { ageMs: 0, source: "deployment-controller" }))
  }
  refreshStatuses(cluster)
}

/** Trivy Operator scans what is new, as a rollout's ReplicaSet, and its reports of what no longer runs go. */
function scanTrivyLater(cluster: string) {
  if (!all(cluster, "Namespace").some((n) => n.metadata.name === TRIVY_NS)) return
  schedule(4000, () => {
    const objs = all(cluster)
    const scanned = objs.filter(isScanned)
    const uids = new Set(scanned.map((o) => o.metadata.uid))
    const reported = new Set<string | undefined>()
    for (const o of objs) {
      const of = isTrivyReport(o) ? o.metadata.ownerReferences?.[0] : undefined
      if (!of || of.kind === "ClusterRole") continue
      if (uids.has(of.uid)) reported.add(of.uid)
      else drop(cluster, o)
    }
    for (const o of scanned) if (!reported.has(o.metadata.uid)) for (const report of trivyReports(o, ctxFor(cluster), 0)) put(cluster, report)
  })
}

/** The operator's count of what its reports found, `trivy_image_vulnerabilities` summed: a few more in the past, fixed since. */
function fakeTrivy(cluster: string, q: RangeQuery): PromMatrix {
  const namespace = labelMatcher(q.query, "namespace")
  const severity = labelMatcher(q.query, "severity")
  const reports = all(cluster, "VulnerabilityReport").filter((o) => isTrivyReport(o) && (!namespace || namespace(o.metadata.namespace ?? "")))
  if (!reports.length || !q.query.includes("trivy_image_vulnerabilities")) return { resultType: "matrix", result: [] }
  const now = reports.reduce((n, o) => n + ["Critical", "High", "Medium", "Low", "Unknown"].reduce((m, s) => m + (!severity || severity(s) ? (o.report.summary[`${s.toLowerCase()}Count`] ?? 0) : 0), 0), 0)
  return countSeries(q, (t) => now + (Date.now() / 1000 - t > 1800 ? Math.round(4 * noise(`${cluster}/trivy/${Math.floor(t / 7200)}`)) : 0))
}

function reconcileStatefulSet(cluster: string, s: K8sObject) {
  const ctx = ctxFor(cluster)
  const want = Number(s.spec.replicas ?? 1)
  const fault = s.metadata.annotations?.["fake.kubernetic.com/fault"]
  const pods = ownedBy(cluster, "Pod", s)
  const restartedAt = s.spec.template.metadata?.annotations?.["kubectl.kubernetes.io/restartedAt"]
  for (const p of pods) {
    const idx = Number(p.metadata.name.split("-").pop())
    const stale = restartedAt && p.metadata.annotations?.["kubectl.kubernetes.io/restartedAt"] !== restartedAt
    if (idx >= want || stale) drop(cluster, p)
  }
  const existing = new Set(ownedBy(cluster, "Pod", s).map((p) => p.metadata.name))
  for (let i = 0; i < want; i++) {
    const name = `${s.metadata.name}-${i}`
    if (existing.has(name)) continue
    const size = s.spec.volumeClaimTemplates?.[0]?.spec.resources.requests.storage
    if (size && !all(cluster, "PersistentVolumeClaim", s.metadata.namespace).some((p) => p.metadata.name === `data-${name}`)) {
      const { pvc, pv } = makePvc(ctx, s.metadata.namespace!, `data-${name}`, size, { app: s.metadata.name }, 0, true)
      put(cluster, pvc)
      if (pv) put(cluster, pv)
      if (pv && pvc.spec.storageClassName === LONGHORN_CLASS) provisionLonghorn(cluster, pvc, pv)
    }
    const tpl = {
      ...s.spec.template,
      metadata: { ...s.spec.template.metadata, labels: { ...s.spec.template.metadata.labels, "statefulset.kubernetes.io/pod-name": name } },
    }
    startPod(cluster, s, tpl, name, podStateForReplica(fault, i, want))
    const created = all(cluster, "Pod", s.metadata.namespace).find((p) => p.metadata.name === name)
    if (created && restartedAt) created.metadata.annotations = { "kubectl.kubernetes.io/restartedAt": restartedAt }
  }
  refreshStatuses(cluster)
}

function reconcileApplication(obj: K8sObject) {
  const liveApp = () => all(HUB_CLUSTER, "Application", "argocd").find((a) => a.metadata.uid === obj.metadata.uid)
  // Compared again, then the annotation that asked for it is taken off.
  if (obj.metadata.annotations?.["argocd.argoproj.io/refresh"]) {
    schedule(1200, () => {
      const live = liveApp()
      if (!live?.metadata.annotations) return
      delete live.metadata.annotations["argocd.argoproj.io/refresh"]
      live.status = { ...live.status, reconciledAt: new Date().toISOString() }
      bump(live)
    })
  }
  if (obj.status?.operationState?.phase === "Terminating") {
    schedule(800, () => {
      const live = liveApp()
      if (live?.status?.operationState?.phase !== "Terminating") return
      live.status = { ...live.status, operationState: { ...live.status.operationState, phase: "Failed", message: "Operation terminated", finishedAt: new Date().toISOString() } }
      bump(live)
    })
  }
  if (!obj.operation) return
  const { sync, initiatedBy } = obj.operation
  obj.status = { ...obj.status, operationState: { phase: "Running", message: "one or more tasks are running", startedAt: new Date().toISOString(), operation: obj.operation, syncResult: obj.status?.operationState?.syncResult } }
  delete obj.operation
  schedule(2500, () => {
    const live = liveApp()
    // Terminated meanwhile, it finishes nothing.
    if (live?.status?.operationState?.phase !== "Running") return
    const unreachable = getDb().unreachable.has(live.spec.destination.name)
    const now = new Date().toISOString()
    // A branch or tag is the commit it is at.
    const revision = /^[0-9a-f]{40}$/.test(sync?.revision) ? sync.revision : (live.status.sync?.revision ?? getDb().r.hash(40))
    const history = live.status.history ?? []
    live.status = {
      ...live.status,
      sync: { ...live.status.sync, status: unreachable ? "Unknown" : "Synced", revision },
      ...(unreachable
        ? {}
        : {
            resources: live.status.resources?.map((x: object) => ({ ...x, status: "Synced" })),
            history: [...history, { id: (history.at(-1)?.id ?? -1) + 1, revision, source: live.spec.source, deployedAt: now, initiatedBy: initiatedBy ?? {} }].slice(-10),
          }),
      operationState: unreachable
        ? { phase: "Error", message: `failed to connect to cluster ${live.spec.destination.name}: i/o timeout`, startedAt: live.status.operationState.startedAt, finishedAt: now }
        : { phase: "Succeeded", message: "successfully synced (all tasks run)", startedAt: live.status.operationState.startedAt, finishedAt: now, syncResult: { ...live.status.operationState.syncResult, revision } },
      reconciledAt: now,
    }
    bump(live)
  })
}

/**
 * Flux handles a `reconcile.fluxcd.io/requestedAt` annotation it hasn't seen by
 * reconciling now, unless the object is suspended. A failing object stays
 * failed, but a HelmRelease out of retries: `forceAt` or `resetAt` of the same
 * value has it upgraded again, and this time it works.
 */
function reconcileFlux(cluster: string, obj: K8sObject) {
  const asked = (name: string) => obj.metadata.annotations?.[`reconcile.fluxcd.io/${name}`]
  const requested = asked("requestedAt")
  if (!requested || requested === obj.status?.lastHandledReconcileAt || displayStatus(obj) === "Suspended") return
  const upgrade = obj.kind === "HelmRelease" && (asked("forceAt") === requested || (asked("resetAt") === requested && !!obj.status?.failures))
  schedule(1500, () => {
    const live = all(cluster, obj.kind, obj.metadata.namespace).find((o) => o.metadata.uid === obj.metadata.uid)
    if (!live) return
    const now = new Date().toISOString()
    const conditions = (live.status?.conditions ?? []).map((c: { type: string; status: string }) => (c.type === "Ready" && c.status === "True" ? { ...c, lastTransitionTime: now } : c))
    live.status = { ...live.status, lastHandledReconcileAt: requested, conditions }
    if (live.status.artifact) live.status.artifact = { ...live.status.artifact, lastUpdateTime: now }
    if (live.status.lastScanResult) live.status.lastScanResult = { ...live.status.lastScanResult, scanTime: now }
    if (live.kind === "Kustomization" && live.status.history?.length) {
      const [last, ...before] = live.status.history
      live.status.history = [{ ...last, lastReconciled: now, totalReconciliations: last.totalReconciliations + 1 }, ...before]
    }
    if (upgrade) upgradeRelease(live, now)
    bump(live)
    const ready = live.status.conditions.find((c: { type: string }) => c.type === "Ready")
    if (ready) put(cluster, makeEvent(ctxFor(cluster), live, ready.status === "True" ? "Normal" : "Warning", ready.reason, ready.message, { ageMs: 0, source: fluxControllerOf(live) }))
  })
}

/** What helm-controller records of an upgrade that worked: a new release, those before it superseded. */
function upgradeRelease(hr: K8sObject, now: string) {
  const [last, ...before] = hr.status.history ?? []
  if (!last) return
  const release = { ...last, version: last.version + 1, action: "upgrade", status: "deployed", lastDeployed: now }
  const message = `Helm upgrade succeeded for release ${hr.spec.targetNamespace ?? hr.metadata.namespace}/${hr.spec.releaseName ?? hr.metadata.name}.v${release.version} with chart ${release.chartName}@${release.chartVersion}`
  const supersede = (h: { status: string }) => (h.status === "deployed" ? { ...h, status: "superseded" } : h)
  const { failures: _failures, upgradeFailures: _upgradeFailures, installFailures: _installFailures, ...status } = hr.status
  hr.status = {
    ...status,
    history: [release, supersede(last), ...before.map(supersede)].slice(0, 5),
    conditions: ["Ready", "Released"].map((type) => ({ type, status: "True", reason: "UpgradeSucceeded", message, lastTransitionTime: now, observedGeneration: hr.metadata.generation })),
  }
}

// ------------------------------------------------------------------ CloudNativePG

function liveOf(cluster: string, obj: K8sObject): K8sObject | undefined {
  return all(cluster, obj.kind, obj.metadata.namespace).find((o) => o.metadata.uid === obj.metadata.uid)
}

function pgCluster(cluster: string, ns: string | undefined, name: string): K8sObject | undefined {
  return all(cluster, "Cluster", ns).find((o) => isCnpg(o) && o.metadata.name === name)
}

const instanceNumber = (pod: K8sObject) => Number(pod.metadata.name.split("-").pop())

/**
 * The operator's loop, roughly: the primary first, then one replica at a time
 * (instance names are never reused), scale-down removes the newest replicas
 * and their volumes, and `kubectl.kubernetes.io/restartedAt` on the Cluster
 * restarts the instances replicas first. Deleted instances come back.
 */
function reconcileCnpgCluster(cluster: string, c: K8sObject) {
  const ctx = ctxFor(cluster)
  const ns = c.metadata.namespace!
  if (!coreServices(cluster, ns).some((s) => s.metadata.name === `${c.metadata.name}-rw`)) {
    for (const o of clusterServices(ctx, c, 0)) put(cluster, o)
  }
  c.status ??= {}
  const pods = ownedBy(cluster, "Pod", c).sort((a, b) => instanceNumber(a) - instanceNumber(b))
  const want = Math.max(1, Number(c.spec.instances ?? 1))

  // Scale down: newest replicas first, with their volumes.
  const replicas = pods.filter((p) => p.metadata.labels?.["cnpg.io/instanceRole"] !== "primary")
  const excess = Math.max(0, pods.length - want)
  for (const p of excess ? replicas.slice(-excess) : []) {
    drop(cluster, p)
    for (const v of ownedBy(cluster, "PersistentVolumeClaim", c).filter((x) => x.metadata.labels?.["cnpg.io/instanceName"] === p.metadata.name)) drop(cluster, v)
    put(cluster, makeEvent(ctx, c, "Normal", "ScaleDown", `Scaling down: removing instance ${p.metadata.name}`, { ageMs: 0, source: "cloudnative-pg" }))
  }

  // Rolling restart: replicas first, the primary last, one at a time.
  const restartedAt = c.metadata.annotations?.["kubectl.kubernetes.io/restartedAt"]
  const live = ownedBy(cluster, "Pod", c)
  if (restartedAt) {
    const stale = live.filter((p) => p.metadata.annotations?.["cnpg.io/restartedAt"] !== restartedAt)
    const next = stale.find((p) => p.metadata.labels?.["cnpg.io/instanceRole"] !== "primary") ?? stale[0]
    const restarting = !!next && live.every(isPodReady)
    if (restarting) {
      drop(cluster, next)
      startPod(cluster, c, { metadata: { labels: next.metadata.labels }, spec: next.spec }, next.metadata.name, "Running")
      const created = all(cluster, "Pod", ns).find((p) => p.metadata.name === next.metadata.name)
      if (created) created.metadata.annotations = { "cnpg.io/restartedAt": restartedAt }
      put(cluster, makeEvent(ctx, c, "Normal", "RestartInstance", `Restarting instance ${next.metadata.name}`, { ageMs: 0, source: "cloudnative-pg" }))
    }
    if (stale.length > (restarting ? 1 : 0)) schedule(2500, () => (liveOf(cluster, c) ? reconcileCnpgCluster(cluster, liveOf(cluster, c)!) : undefined))
  }

  // Scale up / recreate: one instance at a time, once the others are ready.
  const current = ownedBy(cluster, "Pod", c)
  const hasPrimary = current.some((p) => p.metadata.labels?.["cnpg.io/instanceRole"] === "primary")
  if (current.length < want && current.every(isPodReady)) {
    const serial = Math.max(Number(c.status.latestGeneratedNode ?? 0), ...current.map(instanceNumber)) + 1
    // A lost instance comes back under its own name, with its volume.
    const lost = (c.status.instanceNames as string[] | undefined)?.find((n) => !current.some((p) => p.metadata.name === n))
    const n = lost ? Number(lost.split("-").pop()) : serial
    const role = hasPrimary ? "replica" : "primary"
    if (!all(cluster, "PersistentVolumeClaim", ns).some((v) => v.metadata.name === `${c.metadata.name}-${n}`)) {
      for (const v of instanceVolumes(ctx, c, n, 0, true)) put(cluster, v)
    }
    startPod(cluster, c, instanceTemplate(c, n, role), `${c.metadata.name}-${n}`, "Running")
    const created = all(cluster, "Pod", ns).find((p) => p.metadata.name === `${c.metadata.name}-${n}`)
    if (created && restartedAt) created.metadata.annotations = { "cnpg.io/restartedAt": restartedAt }
    if (!lost) c.status.latestGeneratedNode = n
    put(cluster, makeEvent(ctx, c, "Normal", role === "primary" ? "CreatingPrimary" : "CreatingInstance", role === "primary" ? `Primary instance ${c.metadata.name}-${n} (initdb)` : `Creating instance ${c.metadata.name}-${n}`, { ageMs: 0, source: "cloudnative-pg" }))
  }
  if (ownedBy(cluster, "Pod", c).length < want) schedule(3000, () => (liveOf(cluster, c) ? reconcileCnpgCluster(cluster, liveOf(cluster, c)!) : undefined))

  // Managed roles need their password secret.
  const roles = (c.spec.managed?.roles ?? []) as { name: string; ensure?: string; passwordSecret?: { name: string } }[]
  if (roles.length) {
    const secrets = new Set(all(cluster, "Secret", ns).map((s) => s.metadata.name))
    const byStatus: Record<string, string[]> = { reconciled: [], "not-managed": [c.spec.bootstrap?.initdb?.owner ?? "app"], reserved: ["postgres", "streaming_replica"] }
    const cannotReconcile: Record<string, string[]> = {}
    for (const r of roles) {
      if (r.ensure !== "absent" && r.passwordSecret && !secrets.has(r.passwordSecret.name)) {
        ;(byStatus["pending-reconciliation"] ??= []).push(r.name)
        cannotReconcile[r.name] = [`secret "${r.passwordSecret.name}" not found`]
      } else byStatus.reconciled.push(r.name)
    }
    c.status.managedRolesStatus = { byStatus, ...(Object.keys(cannotReconcile).length ? { cannotReconcile } : {}) }
  } else delete c.status.managedRolesStatus
  refreshStatuses(cluster)
}

/** An on-demand or scheduled backup runs on a standby and finishes a few seconds later, unless archiving is broken. */
function runCnpgBackup(cluster: string, b: K8sObject) {
  const ctx = ctxFor(cluster)
  const c = pgCluster(cluster, b.metadata.namespace, b.spec?.cluster?.name ?? "")
  b.metadata.labels = { ...b.metadata.labels, "cnpg.io/cluster": b.spec?.cluster?.name ?? "" }
  const now = new Date().toISOString()
  const fail = (error: string) => {
    b.status = { phase: "failed", error, startedAt: now, stoppedAt: now, method: b.spec?.method ?? "barmanObjectStore" }
    put(cluster, makeEvent(ctx, b, "Warning", "BackupFailed", error, { ageMs: 0, source: "cloudnative-pg" }))
  }
  if (!c) return fail(`Unknown cluster ${b.spec?.cluster?.name}, will retry in 30 seconds`)
  if (!c.spec.backup) return fail("cannot proceed with the backup as the cluster has no backup section")
  const pods = ownedBy(cluster, "Pod", c).filter(isPodReady)
  const standby = pods.find((p) => p.metadata.labels?.["cnpg.io/instanceRole"] === "replica") ?? pods[0]
  b.status = { phase: "started", method: "barmanObjectStore", online: true, startedAt: now, serverName: c.metadata.name, destinationPath: c.spec.backup.barmanObjectStore?.destinationPath, instanceID: { podName: standby?.metadata.name } }
  schedule(1500, () => {
    const live = liveOf(cluster, b)
    if (!live) return
    live.status = { ...live.status, phase: "running", backupId: now.replace(/[-:]/g, "").slice(0, 15), beginWal: `000000010000000${ctx.r.int(1, 9)}000000${ctx.r.int(10, 99)}` }
    bump(live)
  })
  schedule(5000, () => {
    const live = liveOf(cluster, b)
    const lc = pgCluster(cluster, b.metadata.namespace, b.spec.cluster.name)
    if (!live || !lc) return
    const archiving = lc.status?.conditions?.find((x: { type: string }) => x.type === "ContinuousArchiving")
    const stopped = new Date().toISOString()
    if (archiving?.status === "False") {
      live.status = { ...live.status, phase: "failed", stoppedAt: stopped, error: archiving.message.replace("unexpected failure invoking barman-cloud-wal-archive", "can't execute barman-cloud-backup") }
      lc.status.lastFailedBackup = stopped
    } else {
      live.status = { ...live.status, phase: "completed", stoppedAt: stopped, endWal: `000000010000000${ctx.r.int(1, 9)}000000${ctx.r.int(10, 99)}` }
      lc.status.lastSuccessfulBackup = stopped
    }
    bump(live)
    bump(lc)
  })
}

/** A Database is applied once its cluster runs and its owner role exists. */
function applyCnpgDatabase(cluster: string, d: K8sObject) {
  d.status = { applied: false, message: "Waiting for the cluster to be ready" }
  schedule(1500, () => {
    const live = liveOf(cluster, d)
    if (!live) return
    const c = pgCluster(cluster, d.metadata.namespace, live.spec?.cluster?.name ?? "")
    const owner = live.spec?.owner
    const roles = new Set<string>([c?.spec.bootstrap?.initdb?.owner ?? "app", "postgres", ...(c?.spec.managed?.roles ?? []).filter((r: { ensure?: string }) => r.ensure !== "absent").map((r: { name: string }) => r.name)])
    live.status = !c
      ? { applied: false, message: `cluster "${live.spec?.cluster?.name}" not found`, observedGeneration: live.metadata.generation }
      : owner && !roles.has(owner)
        ? { applied: false, message: `while creating database "${live.spec.name}": ERROR: role "${owner}" does not exist (SQLSTATE 42704)`, observedGeneration: live.metadata.generation }
        : { applied: true, observedGeneration: live.metadata.generation }
    bump(live)
  })
}

function onCreateCnpg(cluster: string, obj: K8sObject) {
  switch (obj.kind) {
    case "Cluster":
      obj.status = { phase: "Setting up primary", instances: 0, readyInstances: 0, latestGeneratedNode: 0, conditions: [] }
      return reconcileCnpgCluster(cluster, obj)
    case "Backup":
      return runCnpgBackup(cluster, obj)
    case "Database":
      return applyCnpgDatabase(cluster, obj)
    case "ScheduledBackup": {
      const next = new Date()
      next.setUTCHours(2, 0, 0, 0)
      if (next.getTime() < Date.now()) next.setUTCDate(next.getUTCDate() + 1)
      obj.status = { lastCheckTime: new Date().toISOString(), nextScheduleTime: next.toISOString() }
      if (obj.spec?.immediate) {
        const now = new Date()
        const b: K8sObject = {
          apiVersion: obj.apiVersion,
          kind: "Backup",
          metadata: { name: `${obj.metadata.name}-${now.toISOString().replace(/[-:T]/g, "").slice(0, 14)}`, namespace: obj.metadata.namespace, uid: uid(getDb().r), resourceVersion: "1", creationTimestamp: now.toISOString(), labels: { "cnpg.io/scheduled-backup": obj.metadata.name }, ownerReferences: [{ apiVersion: obj.apiVersion, kind: obj.kind, name: obj.metadata.name, uid: obj.metadata.uid!, controller: true }] },
          spec: { cluster: obj.spec.cluster, method: obj.spec.method ?? "barmanObjectStore", target: obj.spec.target, online: true },
        }
        put(cluster, b)
        runCnpgBackup(cluster, b)
        obj.status.lastScheduleTime = now.toISOString()
      }
      return
    }
    case "Pooler": {
      const c = pgCluster(cluster, obj.metadata.namespace, obj.spec?.cluster?.name ?? "")
      const replicas = Number(obj.spec?.instances ?? 1)
      obj.status = { instances: replicas }
      if (!c) return
      const name = obj.metadata.name
      for (const o of makeDeploymentChain(ctxFor(cluster), obj, { name, image: "ghcr.io/cloudnative-pg/pgbouncer:1.24.1", replicas, port: 5432, labels: { "cnpg.io/poolerName": name, "cnpg.io/podRole": "pooler" }, ageMs: 0 })) put(cluster, o)
      return
    }
  }
}

// ------------------------------------------------------------------ Crunchy Data's PGO

function pgoCluster(cluster: string, ns: string | undefined, name: string): K8sObject | undefined {
  return all(cluster, "PostgresCluster", ns).find((o) => isPgo(o) && o.metadata.name === name)
}

/** An instance's StatefulSet goes, with its pod and its pgdata volume. */
function dropPgoInstance(cluster: string, pg: K8sObject, sts: K8sObject) {
  for (const p of ownedBy(cluster, "Pod", sts)) drop(cluster, p)
  for (const v of ownedBy(cluster, "PersistentVolumeClaim", pg).filter((x) => x.metadata.name === `${sts.metadata.name}-pgdata`)) drop(cluster, v)
  drop(cluster, sts)
  put(cluster, makeEvent(ctxFor(cluster), pg, "Normal", "InstanceDeleted", `Deleted instance ${sts.metadata.name}`, { ageMs: 0, source: "postgrescluster-controller" }))
}

/**
 * PGO's loop, roughly: a StatefulSet of one pod per instance (a new one
 * under a new name, the first ever the primary), scale-down removes the
 * newest replicas and their volumes, `spec.shutdown` scales every instance
 * and pgBouncer to nothing, `spec.metadata.annotations.restarted` restarts
 * the instances, and the `pgbackrest-backup` annotation, changed, runs the
 * manual backup. PGUpgrades of the cluster are looked at again.
 */
function reconcilePostgresCluster(cluster: string, pg: K8sObject) {
  const ctx = ctxFor(cluster)
  const ns = pg.metadata.namespace!
  const name = pg.metadata.name
  if (!coreServices(cluster, ns).some((s) => s.metadata.name === `${name}-primary`)) for (const o of pgoServices(ctx, pg, 0)) put(cluster, o)
  pg.status ??= {}
  const sets = (pg.spec.instances ?? []) as { name: string; replicas?: number }[]
  const setOf = (s: K8sObject) => s.metadata.labels?.[pgoLabel("instance-set")]
  const isMaster = (s: K8sObject) => s.spec.template.metadata.labels?.[pgoLabel("role")] === "master"
  // Instance sets taken out of the spec go whole.
  for (const s of ownedBy(cluster, "StatefulSet", pg).filter((x) => !sets.some((set) => set.name === setOf(x)))) dropPgoInstance(cluster, pg, s)
  let hasMaster = ownedBy(cluster, "StatefulSet", pg).some(isMaster)
  const restarted = pg.spec.metadata?.annotations?.restarted
  for (const set of sets) {
    const own = () => ownedBy(cluster, "StatefulSet", pg).filter((x) => setOf(x) === set.name).sort((a, b) => a.metadata.creationTimestamp!.localeCompare(b.metadata.creationTimestamp!))
    const want = Math.max(0, Number(set.replicas ?? 1))
    const excess = Math.max(0, own().length - want)
    if (excess) for (const s of own().filter((x) => !isMaster(x)).slice(-excess)) dropPgoInstance(cluster, pg, s)
    for (let i = own().length; i < want; i++) {
      const { sts, volumes } = pgoInstance(ctx, pg, set, instanceSuffix(ctx.r), hasMaster ? "replica" : "master", 0)
      hasMaster = true
      for (const v of volumes) put(cluster, v)
      put(cluster, sts)
      put(cluster, makeEvent(ctx, pg, "Normal", "InstanceCreated", `Created instance ${sts.metadata.name}`, { ageMs: 0, source: "postgrescluster-controller" }))
    }
    // Each runs one pod, none while shut down.
    for (const s of own()) {
      let changed = false
      const replicas = pg.spec.shutdown ? 0 : 1
      if (Number(s.spec.replicas) !== replicas) {
        s.spec.replicas = replicas
        changed = true
      }
      const annotations = s.spec.template.metadata.annotations ?? {}
      if (restarted && annotations["kubectl.kubernetes.io/restartedAt"] !== restarted) {
        s.spec.template.metadata.annotations = { ...annotations, "kubectl.kubernetes.io/restartedAt": restarted }
        changed = true
      }
      if (changed) {
        s.metadata.generation = (s.metadata.generation ?? 1) + 1
        bump(s)
      }
      reconcileStatefulSet(cluster, s)
    }
  }

  // pgBouncer, scaled with the cluster.
  const bouncer = ownedBy(cluster, "Deployment", pg).find((d) => d.metadata.name === `${name}-pgbouncer`)
  if (pg.spec.proxy?.pgBouncer && !bouncer) {
    for (const o of pgoPgbouncer(ctx, pg, 0)) put(cluster, o)
    if (!coreServices(cluster, ns).some((s) => s.metadata.name === `${name}-pgbouncer`)) {
      for (const o of pgoServices(ctx, pg, 0).filter((x) => x.metadata.name === `${name}-pgbouncer`)) put(cluster, o)
    }
  } else if (bouncer) {
    const want = pg.spec.shutdown || !pg.spec.proxy?.pgBouncer ? 0 : Number(pg.spec.proxy.pgBouncer.replicas ?? 1)
    if (Number(bouncer.spec.replicas) !== want) {
      bouncer.spec.replicas = want
      bump(bouncer)
    }
    reconcileDeployment(cluster, bouncer)
  }

  // A manual backup, once per value of its annotation.
  const id = pg.metadata.annotations?.[pgoLabel("pgbackrest-backup")]
  if (id && pg.spec.backups?.pgbackrest?.manual && pg.status.pgbackrest?.manualBackup?.id !== id) runPgoBackup(cluster, pg, id)

  for (const u of all(cluster, "PGUpgrade", ns).filter((x) => isPgo(x) && x.spec?.postgresClusterName === name)) reconcilePgUpgrade(cluster, u)
  refreshStatuses(cluster)
}

/** The manual backup's Job, which fails as the scheduled ones last did. */
function runPgoBackup(cluster: string, pg: K8sObject, id: string) {
  const ctx = ctxFor(cluster)
  const job = pgoBackupJob(ctx, pg, `${pg.metadata.name}-backup-${ctx.r.hash(4)}`, "manual", 0)
  put(cluster, job)
  runJob(cluster, job)
  const failing = !!(pg.status?.pgbackrest?.scheduledBackups as { failed?: number }[] | undefined)?.[0]?.failed
  pg.status.pgbackrest = { ...pg.status.pgbackrest, manualBackup: { name: job.metadata.name, id, finished: false, active: 1 } }
  bump(pg)
  schedule(11_000, () => {
    const j = liveOf(cluster, job)
    const p = liveOf(cluster, pg)
    if (!j || !p) return
    const now = new Date().toISOString()
    if (failing) {
      j.status = { startTime: j.status?.startTime, failed: 3, conditions: [{ type: "Failed", status: "True", reason: "BackoffLimitExceeded", message: "Job has reached the specified backoff limit", lastTransitionTime: now }] }
      for (const pod of ownedBy(cluster, "Pod", j)) {
        pod.status.phase = "Failed"
        pod.status.containerStatuses = pod.status.containerStatuses.map((s: object) => ({ ...s, ready: false, state: { terminated: { exitCode: 82, reason: "Error", finishedAt: now } } }))
        bump(pod)
      }
      put(cluster, makeEvent(ctx, j, "Warning", "BackoffLimitExceeded", "Job has reached the specified backoff limit", { ageMs: 0, source: "job-controller" }))
    }
    p.status.pgbackrest = { ...p.status.pgbackrest, manualBackup: { name: j.metadata.name, id, finished: true, ...(failing ? { failed: 3 } : { succeeded: 1, completionTime: now }) } }
    bump(j)
    bump(p)
  })
}

/** A PGUpgrade runs once its cluster allows it and is shut down, and is done a few seconds later. */
function reconcilePgUpgrade(cluster: string, u: K8sObject) {
  const now = new Date().toISOString()
  const conditions = pgUpgradeConditions(u, pgoCluster(cluster, u.metadata.namespace, u.spec?.postgresClusterName ?? ""), now)
  if (!conditions) return
  const prev = u.status?.conditions?.find((c: { type: string }) => c.type === "Progressing")
  if (prev?.reason === conditions[0].reason) return
  u.status = { ...u.status, conditions, observedGeneration: u.metadata.generation ?? 1 }
  bump(u)
  if (conditions[0].status !== "True") return
  const ctx = ctxFor(cluster)
  put(cluster, makeEvent(ctx, u, "Normal", "PGUpgradeProgressing", `Upgrading ${u.spec.postgresClusterName} from ${u.spec.fromPostgresVersion} to ${u.spec.toPostgresVersion}`, { ageMs: 0, source: "pgupgrade-controller" }))
  schedule(6000, () => {
    const live = liveOf(cluster, u)
    if (!live) return
    const at = new Date().toISOString()
    live.status = {
      ...live.status,
      conditions: [
        { type: "Progressing", status: "False", reason: "PGUpgradeSucceeded", message: "Upgrade done", lastTransitionTime: at, observedGeneration: live.metadata.generation ?? 1 },
        { type: "Succeeded", status: "True", reason: "PGUpgradeSucceeded", message: "Upgrade done", lastTransitionTime: at, observedGeneration: live.metadata.generation ?? 1 },
      ],
    }
    bump(live)
    put(cluster, makeEvent(ctx, live, "Normal", "PGUpgradeSucceeded", `Upgraded ${live.spec.postgresClusterName} to ${live.spec.toPostgresVersion}: set its postgresVersion and image, and start it again`, { ageMs: 0, source: "pgupgrade-controller" }))
  })
}

function onCreatePgo(cluster: string, obj: K8sObject) {
  switch (obj.kind) {
    case "PostgresCluster":
      obj.status = {}
      return reconcilePostgresCluster(cluster, obj)
    case "PGUpgrade":
      obj.status = {}
      return reconcilePgUpgrade(cluster, obj)
    case "PGAdmin":
      obj.status = { observedGeneration: obj.metadata.generation ?? 1 }
      return
  }
}

// ------------------------------------------------------------------ External Secrets

const ESO_GROUP = "external-secrets.io"
const isEso = (o: K8sObject) => parseApiVersion(o.apiVersion).group === ESO_GROUP
const isReady = (o: K8sObject | undefined) => !!o?.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True")

function secretStore(cluster: string, ns: string | undefined, ref: { kind?: string; name?: string } | undefined): K8sObject | undefined {
  const kind = ref?.kind ?? "SecretStore"
  return all(cluster, kind, kind === "SecretStore" ? ns : undefined).find((s) => isEso(s) && s.metadata.name === ref?.name)
}

/**
 * The ExternalSecret controller, once per change (a `force-sync` annotation is
 * one): fetch every key through the store and write the target Secret, or
 * report why not and leave the Secret as it was. Keys listed in the store's
 * `fake.kubernetic.com/missing-keys` don't exist in its backend.
 */
function syncExternalSecret(cluster: string, es: K8sObject) {
  schedule(1200, () => {
    const live = liveOf(cluster, es)
    if (!live) return
    const ctx = ctxFor(cluster)
    const ns = live.metadata.namespace!
    const ref = live.spec?.secretStoreRef ?? {}
    const kind = ref.kind ?? "SecretStore"
    const store = secretStore(cluster, ns, ref)
    const missing = (store?.metadata.annotations?.["fake.kubernetic.com/missing-keys"] ?? "").split(",").filter(Boolean)
    const data: { secretKey: string; remoteRef: { key: string } }[] = live.spec?.data ?? []
    const bad = data.findIndex((d) => missing.includes(d.remoteRef?.key))
    const error = !store
      ? `could not get ${kind} "${ref.name}": ${kind.toLowerCase()}s.${ESO_GROUP} "${ref.name}" not found`
      : !isReady(store)
        ? `${kind} "${ref.name}" is not ready`
        : bad >= 0
          ? `error processing spec.data[${bad}] (key: ${data[bad].remoteRef.key}), err: Secret does not exist`
          : undefined
    const now = new Date().toISOString()
    const was = live.status?.conditions?.find((c: { type: string }) => c.type === "Ready")
    const since = (ok: boolean) => (was && (was.status === "True") === ok ? was.lastTransitionTime : now)
    if (error) {
      live.status = { ...live.status, conditions: [{ type: "Ready", status: "False", reason: "SecretSyncedError", message: "could not get secret data from provider", lastTransitionTime: since(false) }] }
      put(cluster, makeEvent(ctx, live, "Warning", "UpdateFailed", error, { ageMs: 0, source: "external-secrets" }))
    } else {
      const name = live.spec?.target?.name ?? live.metadata.name
      const template = live.spec?.target?.template
      const keys = template?.data ? Object.keys(template.data) : data.map((d) => d.secretKey)
      const existing = all(cluster, "Secret", ns).find((x) => x.metadata.name === name)
      const secret: K8sObject = existing ?? {
        apiVersion: "v1",
        kind: "Secret",
        metadata: { name, namespace: ns, uid: uid(ctx.r), resourceVersion: "1", creationTimestamp: now, ...(live.spec?.target?.creationPolicy === "Orphan" ? {} : { ownerReferences: [{ apiVersion: live.apiVersion, kind: live.kind, name: live.metadata.name, uid: live.metadata.uid!, controller: true }] }) },
      }
      secret.type = template?.type ?? existing?.type ?? "Opaque"
      secret.metadata.labels = { ...secret.metadata.labels, "reconcile.external-secrets.io/managed": "true", ...template?.metadata?.labels, ...template?.labels }
      secret.metadata.annotations = { ...secret.metadata.annotations, "reconcile.external-secrets.io/data-hash": ctx.r.hash(32) }
      secret.data = { ...(live.spec?.dataFrom ? existing?.data : {}), ...Object.fromEntries(keys.map((k) => [k, btoa("********")])) }
      bump(secret)
      put(cluster, secret)
      live.status = {
        refreshTime: now,
        syncedResourceVersion: `${live.metadata.generation ?? 1}-${ctx.r.hash(32)}`,
        binding: { name },
        conditions: [{ type: "Ready", status: "True", reason: "SecretSynced", message: "secret synced", lastTransitionTime: since(true) }],
      }
      put(cluster, makeEvent(ctx, live, "Normal", "Updated", "Updated Secret", { ageMs: 0, source: "external-secrets" }))
    }
    bump(live)
  })
}

/** Namespaces a ClusterExternalSecret's `namespaceSelectors` match (matchLabels and In/NotIn/Exists/DoesNotExist). */
function selectedNamespaces(cluster: string, ces: K8sObject): K8sObject[] {
  type Expr = { key: string; operator: string; values?: string[] }
  const selectors: { matchLabels?: Record<string, string>; matchExpressions?: Expr[] }[] = ces.spec?.namespaceSelectors ?? []
  const matches = (labels: Record<string, string>, sel: (typeof selectors)[number]) =>
    Object.entries(sel.matchLabels ?? {}).every(([k, v]) => labels[k] === v) &&
    (sel.matchExpressions ?? []).every((e) =>
      e.operator === "In" ? (e.values ?? []).includes(labels[e.key]) : e.operator === "NotIn" ? !(e.values ?? []).includes(labels[e.key]) : e.operator === "Exists" ? e.key in labels : !(e.key in labels),
    )
  return all(cluster, "Namespace").filter((n) => selectors.some((sel) => matches(n.metadata.labels ?? {}, sel)))
}

/** Stamps the ClusterExternalSecret's ExternalSecret into every namespace it selects, and removes it from the rest. */
function reconcileClusterExternalSecret(cluster: string, ces: K8sObject) {
  const name = ces.spec?.externalSecretName ?? ces.metadata.name
  const selected = selectedNamespaces(cluster, ces).map((n) => n.metadata.name)
  for (const es of all(cluster, "ExternalSecret").filter((o) => o.metadata.ownerReferences?.some((r) => r.uid === ces.metadata.uid))) {
    if (!selected.includes(es.metadata.namespace!)) cascadeDelete(cluster, es)
  }
  const r = getDb().r
  for (const ns of selected) {
    const existing = all(cluster, "ExternalSecret", ns).find((o) => o.metadata.name === name)
    const es: K8sObject = existing ?? {
      apiVersion: ces.apiVersion,
      kind: "ExternalSecret",
      metadata: { name, namespace: ns, uid: uid(r), resourceVersion: "1", generation: 1, creationTimestamp: new Date().toISOString(), ownerReferences: [{ apiVersion: ces.apiVersion, kind: ces.kind, name: ces.metadata.name, uid: ces.metadata.uid!, controller: true }] },
    }
    es.spec = structuredClone(ces.spec?.externalSecretSpec ?? {})
    bump(es)
    put(cluster, es)
    syncExternalSecret(cluster, es)
  }
  ces.status = { externalSecretName: name, provisionedNamespaces: selected, conditions: [{ type: "Ready", status: "True", lastTransitionTime: new Date().toISOString() }] }
}

/** A PushSecret writes its Secret's keys through each store; it needs the Secret and ready stores. */
function syncPushSecret(cluster: string, ps: K8sObject) {
  schedule(1200, () => {
    const live = liveOf(cluster, ps)
    if (!live) return
    const ns = live.metadata.namespace!
    const source = live.spec?.selector?.secret?.name
    const stores: { kind?: string; name?: string }[] = live.spec?.secretStoreRefs ?? []
    const notReady = stores.find((ref) => !isReady(secretStore(cluster, ns, ref)))
    const now = new Date().toISOString()
    const error = !all(cluster, "Secret", ns).some((x) => x.metadata.name === source)
      ? `could not get source secret: secrets "${source}" not found`
      : notReady
        ? `${notReady.kind ?? "SecretStore"} "${notReady.name}" is not ready`
        : undefined
    live.status = error
      ? { ...live.status, conditions: [{ type: "Ready", status: "False", reason: "Errored", message: error, lastTransitionTime: now }] }
      : {
          refreshTime: now,
          syncedResourceVersion: `${live.metadata.generation ?? 1}-${getDb().r.hash(32)}`,
          syncedPushSecrets: Object.fromEntries(stores.map((ref) => [`${ref.kind ?? "SecretStore"}/${ref.name}`, Object.fromEntries((live.spec?.data ?? []).map((d: { match: { remoteRef: { remoteKey: string } } }) => [d.match.remoteRef.remoteKey, d]))])),
          conditions: [{ type: "Ready", status: "True", reason: "Synced", message: "PushSecret synced successfully", lastTransitionTime: now }],
        }
    bump(live)
  })
}

function reconcileEso(cluster: string, obj: K8sObject) {
  switch (obj.kind) {
    case "ExternalSecret":
      return syncExternalSecret(cluster, obj)
    case "ClusterExternalSecret":
      return reconcileClusterExternalSecret(cluster, obj)
    case "PushSecret":
      return syncPushSecret(cluster, obj)
    case "SecretStore":
    case "ClusterSecretStore":
      // The fake can't reach a backend: a new or changed store validates.
      obj.status = { capabilities: "ReadWrite", conditions: [{ type: "Ready", status: "False", reason: "ValidationFailed", message: "validating store", lastTransitionTime: new Date().toISOString() }] }
      schedule(1000, () => {
        const live = liveOf(cluster, obj)
        if (!live) return
        live.status = { capabilities: "ReadWrite", conditions: [{ type: "Ready", status: "True", reason: "Valid", message: "store validated", lastTransitionTime: new Date().toISOString() }] }
        bump(live)
      })
      return
  }
}

// ------------------------------------------------------------------ Sealed Secrets

/**
 * The Sealed Secrets controller, once per change: write the Secret, or say why
 * not. It opens nothing here, so what has a sealed value's shape is taken as
 * one sealed for it.
 */
function unseal(cluster: string, obj: K8sObject) {
  schedule(900, () => {
    const live = liveOf(cluster, obj)
    if (!live) return
    // One change of its metadata alone it doesn't look at again.
    if (live.status?.observedGeneration === (live.metadata.generation ?? 1)) return
    const ctx = ctxFor(cluster)
    const { name, namespace } = live.metadata
    const bad = Object.entries(live.spec?.encryptedData ?? {}).filter(([, v]) => !looksSealed(v)).map(([k]) => k)
    const existing = all(cluster, "Secret", namespace).find((s) => s.metadata.name === name)
    const foreign = existing && !existing.metadata.ownerReferences?.some((o) => o.uid === live.metadata.uid)
    const now = new Date().toISOString()
    const failed = bad.length ? cantUnseal(bad) : foreign ? notManaged(name) : undefined
    live.status = syncedStatus(live, failed, now)
    if (failed) {
      put(cluster, makeEvent(ctx, live, "Warning", bad.length ? "ErrUnsealFailed" : "ErrUpdateFailed", bad.length ? `Failed to unseal: ${failed}` : failed.replace("failed update: ", ""), { ageMs: 0, source: "sealed-secrets" }))
    } else {
      const secret = unsealed(live, existing?.metadata ?? { name, namespace, uid: uid(ctx.r), resourceVersion: "1", creationTimestamp: now })
      bump(secret)
      put(cluster, secret)
      put(cluster, makeEvent(ctx, live, "Normal", "Unsealed", "SealedSecret unsealed successfully", { ageMs: 0, source: "sealed-secrets" }))
    }
    bump(live)
  })
}

/** What the controller's own metrics say: each SealedSecret's Synced condition (1, or -1), and the times it tried and failed. */
function fakeSealedSecrets(cluster: string, q: RangeQuery): PromMatrix {
  const takes = labelMatcher(q.query, "namespace") ?? (() => true)
  const mine = all(cluster, "SealedSecret").filter((o) => isSealedSecret(o) && takes(o.metadata.namespace!))
  if (!mine.length) return { resultType: "matrix", result: [] }
  if (q.query.includes("_condition_info")) {
    const wants = /== bool -1/.test(q.query) ? "False" : "True"
    const objects = mine.map((o) => conditionHistory(o, "Synced"))
    return countSeries(q, (t) => objects.filter((at) => at(t) === wants).length)
  }
  // It goes over all of them again now and then, and tries six times each one that fails.
  const failing = mine.filter((o) => o.status?.conditions?.[0]?.status === "False").length
  const passes = (t: number) => (Math.floor(t / 3600) % 6 === 0 ? 1 : 0)
  return countSeries(q, (t) => passes(t) * (q.query.includes("_unseal_errors_total") ? failing * 6 : mine.length + failing * 5))
}

// ------------------------------------------------------------------ KEDA

const conditionOf = (o: K8sObject, type: string): string | undefined => o.status?.conditions?.find((c: { type: string }) => c.type === type)?.status

/** What a ScaledObject scales, if it is there: its namespace's, a Deployment unless it says otherwise. */
function scaleTarget(cluster: string, so: K8sObject): K8sObject | undefined {
  const ref = so.spec?.scaleTargetRef ?? {}
  return all(cluster, ref.kind ?? "Deployment", so.metadata.namespace).find((o) => o.metadata.name === ref.name && (!ref.apiVersion || parseApiVersion(ref.apiVersion).group === parseApiVersion(o.apiVersion).group))
}

/** Why a trigger of `o` can't be read, as KEDA's event says it: an authentication that isn't there, or one whose Secret lacks its key. */
function triggerFault(cluster: string, o: K8sObject): string | undefined {
  for (const t of triggersOf(o)) {
    const ref = t.authenticationRef
    if (!ref?.name) continue
    const kind = ref.kind ?? "TriggerAuthentication"
    const auth = all(cluster, kind, kind === "TriggerAuthentication" ? o.metadata.namespace : undefined).find((a) => isKeda(a) && a.metadata.name === ref.name)
    if (!auth) return `error getting ${kind.toLowerCase()} "${ref.name}": ${kind}.keda.sh "${ref.name}" not found`
    // A ClusterTriggerAuthentication's Secrets are KEDA's own namespace's.
    const ns = kind === "TriggerAuthentication" ? o.metadata.namespace : KEDA_NS
    for (const s of (auth.spec?.secretTargetRef ?? []) as { parameter: string; name: string; key: string }[]) {
      const secret = all(cluster, "Secret", ns).find((x) => x.metadata.name === s.name)
      if (!(s.key in (secret?.data ?? {}))) return `error parsing ${t.type} metadata: missing required parameter "${s.parameter}" in [authParams triggerMetadata resolvedEnv]`
    }
  }
}

function scaleTo(cluster: string, target: K8sObject, replicas: number) {
  if (Number(target.spec.replicas ?? 1) === replicas) return
  target.spec.replicas = replicas
  target.metadata.generation = (target.metadata.generation ?? 1) + 1
  bump(target)
  if (target.kind === "Deployment") reconcileDeployment(cluster, target)
  else if (target.kind === "StatefulSet") reconcileStatefulSet(cluster, target)
}

/** Keeps when a pause began: the fake's own record, as KEDA's conditions carry no time. */
function markPaused(o: K8sObject, paused: boolean) {
  const { [PAUSED_SINCE]: since, ...annotations } = o.metadata.annotations ?? {}
  o.metadata.annotations = paused ? { ...annotations, [PAUSED_SINCE]: since ?? new Date().toISOString() } : annotations
}

/** Each trigger authentication's status names what uses it. */
function refreshTriggerAuths(cluster: string) {
  const objs = all(cluster)
  for (const auth of objs.filter((o) => isKeda(o) && o.kind.endsWith("TriggerAuthentication"))) {
    const status = authStatus(auth, objs)
    if (JSON.stringify(status) === JSON.stringify(auth.status ?? {})) continue
    auth.status = status
    bump(auth)
  }
}

/**
 * KEDA's operator on a ScaledObject: paused, it takes the HPA away and scales
 * to the count asked for, if any; else it keeps the HPA and the target within
 * its bounds. A trigger that can't be read leaves the replicas alone, or runs
 * the fallback's. One activated only by requests starts idle, as nobody has
 * asked for it yet.
 */
function reconcileScaledObject(cluster: string, so: K8sObject) {
  schedule(900, () => {
    const live = liveOf(cluster, so)
    if (!live) return
    const ctx = ctxFor(cluster)
    const ns = live.metadata.namespace!
    const event = (type: "Normal" | "Warning", reason: string, message: string) => put(cluster, makeEvent(ctx, live, type, reason, message, { ageMs: 0, source: "keda-operator" }))
    const target = scaleTarget(cluster, live)
    const hpa = all(cluster, "HorizontalPodAutoscaler", ns).find((h) => h.metadata.ownerReferences?.some((r) => r.uid === live.metadata.uid))
    const wasPaused = conditionOf(live, "Paused") === "True"
    const paused = isKedaPaused(live)
    live.metadata.labels = { ...live.metadata.labels, "scaledobject.keda.sh/name": live.metadata.name }
    markPaused(live, paused)
    const finish = (state: KedaState, why?: string) => {
      const at = state === "active" ? new Date().toISOString() : live.status?.lastActiveTime
      live.status = scaledObjectStatus(live, target, state, { lastActive: at, why, failures: live.spec?.fallback?.failureThreshold })
      bump(live)
      refreshTriggerAuths(cluster)
    }
    if (!target) {
      const { kind = "Deployment", name } = live.spec?.scaleTargetRef ?? {}
      const why = "ScaledObject doesn't have correct scaleTargetRef specification"
      event("Warning", "ScaledObjectCheckFailed", `${why}: ${kind.toLowerCase()}s.apps "${name}" not found`)
      return finish("invalid", why)
    }
    if (paused) {
      if (hpa) cascadeDelete(cluster, hpa)
      const count = pausedCount(live)
      if (count !== undefined && Number.isInteger(count)) scaleTo(cluster, target, count)
      if (!wasPaused) event("Normal", "ScaledObjectPaused", "ScaledObject is paused")
      return finish("paused")
    }
    if (wasPaused && !["scale-in", "scale-out"].some((w) => live.metadata.annotations?.[`autoscaling.keda.sh/paused-${w}`] === "true")) event("Normal", "ScaledObjectUnpaused", "pause annotation removed for ScaledObject")
    const fallback = Number(live.spec?.fallback?.replicas ?? 0)
    const fault = triggerFault(cluster, live)
    const failing = !!fault || conditionOf(live, "Fallback") === "True"
    if (failing && !fallback) {
      event("Warning", "KEDAScalerFailed", fault ?? "error getting the scaler's metric")
      return finish("error")
    }
    const now = Number(target.spec.replicas ?? 1)
    const min = Number(live.spec?.minReplicaCount ?? 0)
    const max = Number(live.spec?.maxReplicaCount ?? 100)
    const forced = live.metadata.annotations?.["autoscaling.keda.sh/force-activation"] === "true"
    const known = conditionOf(live, "Active")
    const waiting = triggersOf(live).every((t) => t.type === "external-push")
    const idle = !failing && !forced && min === 0 && (known === "False" || (known === undefined && (now === 0 || waiting)))
    const want = failing ? fallback : idle ? Number(live.spec?.idleReplicaCount ?? 0) : Math.min(max, Math.max(1, min, now))
    if (now !== want) {
      if (now === 0) event("Normal", "KEDAScaleTargetActivated", `Scaled apps/v1.${target.kind} ${ns}/${target.metadata.name} from 0 to ${want}, triggered by ${triggersOf(live)[0]?.type}Scaler`)
      else if (want === 0) event("Normal", "KEDAScaleTargetDeactivated", `Deactivated apps/v1.${target.kind} ${ns}/${target.metadata.name} from ${now} to 0`)
      scaleTo(cluster, target, want)
    }
    const state: KedaState = failing ? "fallback" : idle ? "idle" : "active"
    const next = kedaHpa(ctx, live, target, state, 0)
    if (hpa && hpa.metadata.name === next.metadata.name) {
      const changed = JSON.stringify(hpa.spec) !== JSON.stringify(next.spec)
      Object.assign(hpa, { spec: next.spec, status: next.status, metadata: { ...hpa.metadata, labels: next.metadata.labels, generation: (hpa.metadata.generation ?? 1) + Number(changed) } })
      bump(hpa)
    } else {
      if (hpa) cascadeDelete(cluster, hpa)
      put(cluster, next)
      event("Normal", "KEDAScalersStarted", `Scaler ${triggersOf(live)[0]?.type} is built`)
    }
    if (conditionOf(live, "Ready") !== "True") event("Normal", "ScaledObjectReady", "ScaledObject is ready for scaling")
    finish(state)
  })
}

/** KEDA's operator on a ScaledJob: once it is ready, or runs again after a pause, a Job for what waits in its queue. */
function reconcileScaledJob(cluster: string, sj: K8sObject) {
  schedule(900, () => {
    const live = liveOf(cluster, sj)
    if (!live) return
    const ctx = ctxFor(cluster)
    const event = (type: "Normal" | "Warning", reason: string, message: string) => put(cluster, makeEvent(ctx, live, type, reason, message, { ageMs: 0, source: "keda-operator" }))
    const paused = isKedaPaused(live)
    const before = { ready: conditionOf(live, "Ready"), paused: conditionOf(live, "Paused") }
    markPaused(live, paused)
    const fault = paused ? undefined : triggerFault(cluster, live)
    const state: KedaState = paused ? "paused" : fault ? "error" : "active"
    if (paused && before.paused !== "True") event("Normal", "ScaledJobPaused", "ScaledJob is paused")
    if (!paused && before.paused === "True") event("Normal", "ScaledJobUnpaused", "ScaledJob is unpaused")
    if (fault) event("Warning", "KEDAScalerFailed", fault)
    if (state === "active" && (before.ready !== "True" || before.paused === "True")) {
      if (before.ready !== "True") event("Normal", "ScaledJobReady", "ScaledJob is ready for scaling")
      const job = kedaJob(ctx, live, 0)
      put(cluster, job)
      runJob(cluster, job)
      event("Normal", "KEDAJobsCreated", "Created 1 jobs")
    }
    live.status = scaledJobStatus(live, state, state === "active" ? new Date().toISOString() : live.status?.lastActiveTime)
    bump(live)
    refreshTriggerAuths(cluster)
  })
}

/** The HTTP add-on's operator: a ScaledObject of its name for an HTTPScaledObject; an InterceptorRoute is only routed. */
function reconcileKedaHttp(cluster: string, obj: K8sObject) {
  const at = new Date().toISOString()
  if (obj.kind === "InterceptorRoute") {
    obj.status = interceptorRouteStatus(obj, at)
    return
  }
  const child = httpScaledObjectChild(ctxFor(cluster), obj, 0)
  const existing = all(cluster, "ScaledObject", obj.metadata.namespace).find((o) => isKeda(o) && o.metadata.name === obj.metadata.name)
  if (existing) {
    existing.spec = child.spec
    existing.metadata.annotations = { ...child.metadata.annotations, ...(existing.metadata.annotations?.[PAUSED_SINCE] ? { [PAUSED_SINCE]: existing.metadata.annotations[PAUSED_SINCE] } : {}) }
    bump(existing)
  } else put(cluster, child)
  reconcileScaledObject(cluster, existing ?? child)
  obj.status = httpScaledObjectStatus(obj, at)
}

/** Whether KEDA's operators took `obj`. */
function reconcileKeda(cluster: string, obj: K8sObject): boolean {
  if (isKedaHttp(obj)) reconcileKedaHttp(cluster, obj)
  else if (isKedaEventing(obj)) obj.status = cloudEventSourceStatus(true)
  else if (!isKeda(obj)) return false
  else if (obj.kind === "ScaledObject") reconcileScaledObject(cluster, obj)
  else if (obj.kind === "ScaledJob") reconcileScaledJob(cluster, obj)
  else retryKeda(cluster)
  return true
}

/** What KEDA couldn't scale is tried again once what it lacked may be there: its target, an authentication, a Secret. */
function retryKeda(cluster: string) {
  for (const o of all(cluster).filter(isKeda)) {
    if (o.kind === "ScaledObject" && conditionOf(o, "Ready") === "False") reconcileScaledObject(cluster, o)
    if (o.kind === "ScaledJob" && conditionOf(o, "Ready") === "False") reconcileScaledJob(cluster, o)
  }
  refreshTriggerAuths(cluster)
}

// ---------------------------------------------------------------- Karpenter

/** Looks at the pools again, once what they add up or the class they name changed. */
function refreshNodePools(cluster: string) {
  const claims = all(cluster, "NodeClaim").filter(isNodeClaim)
  const classes = all(cluster, "EC2NodeClass").filter(isNodeClass)
  for (const p of all(cluster, "NodePool").filter(isNodePool)) {
    const status = nodePoolStatus(p, claims, classes, new Date().toISOString())
    // A condition keeps the time it last changed.
    const before = (type: string) => p.status?.conditions?.find((c: { type: string }) => c.type === type)
    for (const c of status.conditions) if (before(c.type)?.status === c.status) c.lastTransitionTime = before(c.type).lastTransitionTime
    if (JSON.stringify(status) === JSON.stringify(p.status)) continue
    p.status = status
    bump(p)
  }
}

/** A class is looked up in the account, and a pool follows its class. No node is launched for pods that wait. */
function reconcileKarpenter(cluster: string, obj: K8sObject) {
  if (isNodeClass(obj)) {
    obj.status = nodeClassStatus(obj, new Date().toISOString())
    bump(obj)
  }
  refreshNodePools(cluster)
}

/** The node a NodeClaim made goes with it: its pods are evicted first, and run elsewhere. */
function drainNodeOf(cluster: string, claim: K8sObject) {
  drainNode(cluster, claim.status?.nodeName)
}

/** Takes a node away: its pods are evicted first, and run elsewhere. */
function drainNode(cluster: string, node: string | undefined) {
  if (!node) return
  const live = all(cluster, "Node").find((n) => n.metadata.name === node)
  if (live) drop(cluster, live)
  for (const p of all(cluster, "Pod").filter((x) => x.spec?.nodeName === node)) {
    const daemon = p.metadata.ownerReferences?.some((r) => r.kind === "DaemonSet")
    if (daemon) drop(cluster, p)
    else cascadeDelete(cluster, p)
  }
}

/**
 * Karpenter's own metrics: what each pool runs (`resource_type`), its limit,
 * what the pods on its nodes request, and the nodes it launched and took
 * down, by why.
 */
function fakeKarpenter(cluster: string, q: RangeQuery): PromMatrix {
  const takes = labelMatcher(q.query, "nodepool") ?? (() => true)
  const kind = /resource_type="([^"]+)"/.exec(q.query)?.[1] ?? "nodes"
  const pools = all(cluster, "NodePool").filter((p) => isNodePool(p) && takes(p.metadata.name))
  const each: Record<string, number> = { nodes: 1, cpu: 8, memory: 32 * 2 ** 30 }
  const claims = all(cluster, "NodeClaim").filter(isNodeClaim)
  const nodesAt = (pool: string, t: number) => claims.filter((c) => c.metadata.labels?.[POOL_LABEL] === pool && Date.parse(c.metadata.creationTimestamp!) / 1000 <= t).length + pastNodes(pool, t)
  const split = /by \(nodepool\)/.test(q.query)
  const series = (f: (pool: string, t: number) => number, more: Record<string, string> = {}) =>
    split
      ? pools.flatMap((p) => seriesOf(q, { nodepool: p.metadata.name, ...more }, (t) => f(p.metadata.name, t)))
      : pools.length ? seriesOf(q, more, (t) => pools.reduce((n, p) => n + f(p.metadata.name, t), 0)) : []
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  if (q.query.includes("karpenter_nodepools_usage")) return matrix(series((p, t) => nodesAt(p, t) * each[kind]))
  if (q.query.includes("karpenter_nodes_total_pod_requests")) return matrix(series((p, t) => nodesAt(p, t) * each[kind] * (0.55 + 0.2 * noise(`karpenter/${p}/${kind}/${Math.floor(t / 1800)}`))))
  // Counters, as `increase()` over the step reads them: a node more or less than a step before.
  const change = (p: string, t: number) => nodesAt(p, t) - nodesAt(p, t - q.step)
  if (q.query.includes("karpenter_nodeclaims_created_total")) return matrix(series((p, t) => Math.max(0, change(p, t)), { reason: "provisioned" }))
  if (q.query.includes("karpenter_nodeclaims_disrupted_total")) {
    const why = (t: number) => (Math.floor(t / 10_800) % 3 === 0 ? "empty" : "underutilized")
    return matrix(["empty", "underutilized"].flatMap((reason) => series((p, t) => (why(t) === reason ? Math.max(0, -change(p, t)) : 0), { reason })))
  }
  return matrix([])
}

// ---------------------------------------------------------------- OpenShift

const machinesIn = (cluster: string) => all(cluster, "Machine", MACHINE_NS).filter(isMachine)
const poolNamed = (cluster: string, name: string) => all(cluster, "MachineConfigPool").find((p) => isMachineConfigPool(p) && p.metadata.name === name)

/** Looks again at what the sets count of their machines, the pools of their nodes, and the router of its routes. */
function refreshOpenShift(cluster: string) {
  const at = new Date().toISOString()
  const settle = (o: K8sObject, status: K8sObject["status"]) => {
    if (JSON.stringify(status) === JSON.stringify(o.status)) return
    o.status = status
    bump(o)
  }
  for (const s of all(cluster, "MachineSet").filter(isMachineSet)) settle(s, machineSetStatus(s, machinesIn(cluster)))
  for (const p of all(cluster, "MachineConfigPool").filter(isMachineConfigPool)) settle(p, machineConfigPoolStatus(p, all(cluster, "Node"), at))
  const routes = all(cluster, "Route").filter(isOpenShiftRoute)
  for (const r of routes) settle(r, routeStatus(cluster, r, routes, at))
}

/** A set makes the machines it lacks, each an instance that then joins as a node, and takes down the newest of those it has too many of. */
function reconcileMachineSet(cluster: string, set: K8sObject) {
  schedule(1000, () => {
    const live = liveOf(cluster, set)
    if (!live) return
    const ctx = ctxFor(cluster)
    const own = machinesOf(live, machinesIn(cluster)).sort((a, b) => Date.parse(b.metadata.creationTimestamp!) - Date.parse(a.metadata.creationTimestamp!))
    const wanted = live.spec.replicas ?? 1
    for (const m of own.slice(0, Math.max(0, own.length - wanted))) {
      drop(cluster, m)
      drainNode(cluster, m.status?.nodeRef?.name)
    }
    for (let i = own.length; i < wanted; i++) {
      const m = makeMachine(ctx, live, 0)
      // As the one there is: its zone has no such instance.
      const refused = own.find((o) => o.status?.phase === "Failed")
      if (refused) m.status = { ...structuredClone(refused.status), lastUpdated: new Date().toISOString() }
      put(cluster, m)
      if (refused) continue
      schedule(3000, () => {
        if (!liveOf(cluster, m)) return
        provision(m, ctx.r, new Date().toISOString())
        bump(m)
      })
      schedule(8000, () => {
        if (!liveOf(cluster, m)) return
        const node = nodeOfMachine(ctx, m, poolNamed(cluster, "worker"), FLEET.find((c) => c.name === cluster)?.version ?? "")
        put(cluster, node)
        join(m, node, new Date().toISOString())
        bump(m)
        refreshOpenShift(cluster)
      })
    }
    refreshOpenShift(cluster)
  })
}

/** Has OpenShift's controllers look again at one of theirs that changed. Whether it is one. */
function reconcileOpenShift(cluster: string, obj: K8sObject): boolean {
  if (isMachineSet(obj)) reconcileMachineSet(cluster, obj)
  else if (isOpenShiftRoute(obj)) {
    defaultRoute(cluster, obj)
    schedule(600, () => refreshOpenShift(cluster))
  } else if (isMachineConfigPool(obj)) schedule(600, () => refreshOpenShift(cluster))
  else return isMachine(obj)
  return true
}

/**
 * What the cluster version operator, the machine config and machine API
 * controllers and the router count, summed: as things are now since each
 * object was made, but for the update, which each says when it began.
 */
function fakeOpenShift(cluster: string, q: RangeQuery): PromMatrix {
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  const seconds = (iso: string | undefined) => Date.parse(iso ?? "") / 1000 || -Infinity
  const named = (label: string, objs: K8sObject[]) => ((takes) => objs.filter((o) => !takes || takes(o.metadata.name)))(labelMatcher(q.query, label))
  if (q.query.includes("cluster_operator_")) {
    const operators = all(cluster, "ClusterOperator")
    if (!operators.length) return matrix([])
    const wrong = operators.flatMap((o) => o.status.conditions.filter((c: { type: string; status: string }) => (c.type === "Degraded" && c.status === "True") || (c.type === "Available" && c.status === "False")))
    return countSeries(q, (t) => wrong.filter((c) => t >= seconds(c.lastTransitionTime)).length)
  }
  if (q.query.includes("mco_")) {
    const field = /mco_(updated_|degraded_|unavailable_)?machine_count/.exec(q.query)?.[1] ?? ""
    const pools = named("pool", all(cluster, "MachineConfigPool").filter(isMachineConfigPool))
    return matrix(
      pools.flatMap((p) => {
        const { status } = p
        const began = seconds(status.conditions.find((c: { type: string }) => c.type === "Updated")?.lastTransitionTime)
        // Before the update every node was on the configuration of then, and each took its turn since.
        const step = (t: number) => Math.min(1, Math.max(0, (t - began) / Math.max(1, Date.now() / 1000 - began)))
        return seriesOf(q, {}, (t) =>
          t < seconds(p.metadata.creationTimestamp) ? undefined
          : field === "" ? status.machineCount
          : field === "updated_" ? (t < began ? status.machineCount : Math.floor(status.updatedMachineCount * Math.min(1, step(t) * 1.5) + 1e-6))
          : field === "degraded_" ? status.degradedMachineCount
          : t < began ? 0 : status.unavailableMachineCount,
        )
      }),
    )
  }
  if (q.query.includes("mapi_machine_set_status_")) {
    const running = /_(available|ready)\b/.test(q.query)
    return matrix(
      named("name", all(cluster, "MachineSet").filter(isMachineSet)).flatMap((s) => {
        const own = machinesOf(s, machinesIn(cluster)).filter((m) => !running || m.status?.phase === "Running")
        return seriesOf(q, {}, (t) => (t < seconds(s.metadata.creationTimestamp) ? undefined : own.filter((m) => t >= seconds(m.metadata.creationTimestamp)).length))
      }),
    )
  }
  // The router's, by route: what a passthrough one carries it can't read, so it counts no answers of it.
  const inNs = labelMatcher(q.query, "exported_namespace") ?? (() => true)
  const responses = q.query.includes("_http_responses_total")
  return matrix(
    named("route", all(cluster, "Route").filter((r) => isOpenShiftRoute(r) && inNs(r.metadata.namespace!) && displayStatus(r) === "Admitted" && !(responses && r.spec.tls?.termination === "passthrough"))).flatMap((r) => {
      const load = (t: number) => (t < seconds(r.metadata.creationTimestamp) ? undefined : (6 + 5 * Math.sin((t / 86_400) * 2 * Math.PI)) * (0.8 + 0.4 * noise(`route/${r.metadata.uid}/${Math.floor(t / 300)}`)))
      const of = (metric: Record<string, string>, share: number) => seriesOf(q, metric, (t) => ((v) => (v === undefined ? undefined : v * share))(load(t)))
      if (!responses) return of({}, q.query.includes("bytes_in") ? 900 : 24_000)
      return [["2xx", 0.94], ["3xx", 0.03], ["4xx", 0.025], ["5xx", 0.005]].flatMap(([code, share]) => of({ code: String(code) }, Number(share)))
    }),
  )
}

// ------------------------------------------------------- Operator Lifecycle Manager

/** Carries out a plan once it is approved: the new version beside the old, which goes once the new one runs. */
function reconcileOlm(cluster: string, obj: K8sObject) {
  if (!isInstallPlan(obj)) return
  schedule(1000, () => {
    const plan = liveOf(cluster, obj)
    if (!plan?.spec?.approved || plan.status?.phase !== "RequiresApproval") return
    const subs = () => all(cluster, "Subscription", plan.metadata.namespace).filter((s) => isOlmSubscription(s) && plan.metadata.ownerReferences?.some((r) => r.uid === s.metadata.uid))
    const settle = (o: K8sObject, status: K8sObject["status"]) => {
      o.status = status
      bump(o)
    }
    settle(plan, { ...plan.status, phase: "Installing", startTime: new Date().toISOString() })
    for (const s of subs()) settle(s, subscriptionStatus(s, "Installing"))
    schedule(3000, () => {
      if (!liveOf(cluster, plan)) return
      const made = installPlan(ctxFor(cluster), plan)
      if (!made) return
      const at = new Date().toISOString()
      const old = subs().flatMap((s) => all(cluster, "ClusterServiceVersion", s.metadata.namespace).filter((c) => isCsv(c) && !isCopiedCsv(c) && c.metadata.name === s.status?.installedCSV))
      if (old[0]) made.csv.spec.replaces = old[0].metadata.name
      put(cluster, made.csv)
      settle(plan, { ...plan.status, phase: "Complete", conditions: [{ type: "Installed", status: "True", lastTransitionTime: at, lastUpdateTime: at }], plan: plan.status.plan.map((p: object) => ({ ...p, status: "Created" })) })
      for (const c of old) settle(c, { ...c.status, ...csvStatus("Replacing", "BeingReplaced", `being replaced by csv: ${made.csv.metadata.name}`, at, c.status.conditions) })
      schedule(5000, () => {
        for (const c of old) cascadeDelete(cluster, c)
        if (!liveOf(cluster, made.csv)) return
        for (const o of made.runs) put(cluster, o)
        settle(made.csv, succeeded(made.csv))
        for (const o of copiesOf(ctxFor(cluster), made.csv, all(cluster, "Namespace").map((n) => n.metadata.name))) put(cluster, o)
        for (const s of subs()) settle(s, subscriptionStatus(s, "done"))
      })
    })
  })
}

/** Finds what a new Subscription asks for, and plans it; nothing where its namespace hasn't exactly one OperatorGroup. */
function onCreateSubscription(cluster: string, obj: K8sObject) {
  schedule(1500, () => {
    const sub = liveOf(cluster, obj)
    if (!sub || all(cluster, "OperatorGroup", sub.metadata.namespace).filter(isOlm).length !== 1) return
    const { status, plan } = resolveSubscription(ctxFor(cluster), sub)
    sub.status = status
    bump(sub)
    if (!plan) return
    put(cluster, plan)
    reconcileOlm(cluster, plan)
  })
}

/** OLM's own metrics: how many of what it installs, or connects to, isn't well, each since it last changed. */
function fakeOlm(cluster: string, q: RangeQuery): PromMatrix {
  const inNamespace = labelMatcher(q.query, "namespace") ?? (() => true)
  const csvs = all(cluster, "ClusterServiceVersion").filter((o) => isCsv(o) && !isCopiedCsv(o))
  if (!csvs.length) return { resultType: "matrix", result: [] }
  const wrong = csvs.filter((o) => inNamespace(o.metadata.namespace!) && o.status?.phase !== "Succeeded")
  return countSeries(q, (t) => wrong.filter((o) => t >= Date.parse(o.status.lastTransitionTime) / 1000).length)
}

/** What a ScaledObject's CRD schema and KEDA's admission webhook reject. */
function admitKeda(cluster: string, obj: K8sObject) {
  if (!isKeda(obj) || obj.kind !== "ScaledObject") return
  const { spec, metadata } = obj
  const invalid = (what: string) => new ApiError(422, "Invalid", `ScaledObject.keda.sh "${metadata.name}" is invalid: ${what}`)
  const denied = (why: string) => new ApiError(403, "Forbidden", `admission webhook "vscaledobject.kb.io" denied the request: ${why}`)
  if (!spec?.scaleTargetRef?.name) throw invalid("spec.scaleTargetRef.name: Required value")
  const triggers = triggersOf(obj)
  if (!triggers.length) throw denied("no triggers defined in the ScaledObject/ScaledJob")
  const min = Number(spec.minReplicaCount ?? 0)
  if (min > Number(spec.maxReplicaCount ?? 100)) throw invalid('spec: Invalid value: "object": minReplicaCount must be less than or equal to maxReplicaCount')
  const { kind = "Deployment", name } = spec.scaleTargetRef
  const other = all(cluster, "ScaledObject", metadata.namespace).find((o) => isKeda(o) && o.metadata.name !== metadata.name && o.spec?.scaleTargetRef?.name === name && (o.spec.scaleTargetRef.kind ?? "Deployment") === kind)
  if (other) throw denied(`the workload '${name}' of type 'apps/v1.${kind}' is already managed by the ScaledObject '${other.metadata.name}'`)
  if (min === 0 && triggers.every((t) => t.type === "cpu" || t.type === "memory")) throw denied("scaledobject has only cpu/memory triggers AND minReplica is 0 (scale to zero doesn't work in this case)")
}

// ------------------------------------------------------------------ Kyverno

const kyvernoRuns = (cluster: string) => all(cluster, "Namespace").some((n) => n.metadata.name === KYVERNO_NS)
const kyvernoPolicies = (cluster: string) => [...all(cluster, "ClusterPolicy"), ...all(cluster, "Policy")].filter(isKyvernoPolicy)
const isPolicyException = (o: K8sObject) => o.kind === "PolicyException" && parseApiVersion(o.apiVersion).group === "kyverno.io"
const policyExceptions = (cluster: string) => all(cluster, "PolicyException").filter(isPolicyException)

/**
 * Kyverno's admission webhooks: a request that fails an Enforce rule is
 * denied with every failing rule, and each policy records the attempt.
 */
function admitKyverno(cluster: string, obj: K8sObject) {
  if (!EVALUATED_KINDS.includes(obj.kind) || !kyvernoRuns(cluster)) return
  const blocking = evaluate(obj, kyvernoPolicies(cluster), policyExceptions(cluster)).filter((f) => f.blocks)
  if (!blocking.length) return
  const ctx = ctxFor(cluster)
  for (const f of blocking) put(cluster, blockedEvent(ctx, f, obj))
  const byPolicy = new Map<string, string[]>()
  for (const f of blocking) byPolicy.set(f.policy.metadata.name, [...(byPolicy.get(f.policy.metadata.name) ?? []), `  ${f.rule}: '${f.message}'`])
  // Images are verified by the mutating webhook, patterns by the validating one.
  const webhook = blocking.every((f) => f.message.startsWith("failed to verify image")) ? "mutate.kyverno.svc-fail" : "validate.kyverno.svc-fail"
  const what = [obj.kind, obj.metadata.namespace, obj.metadata.name].filter(Boolean).join("/")
  const reasons = [...byPolicy].map(([p, rules]) => `${p}:\n${rules.join("\n")}`).join("\n")
  throw new ApiError(400, "BadRequest", `admission webhook "${webhook}" denied the request: \n\nresource ${what} was blocked due to the following policies \n\n${reasons}`)
}

/**
 * The background scan of one resource: its report is rebuilt from the
 * current policies and exceptions (and dropped when nothing applies), and a
 * rule it newly fails is recorded on it.
 */
function scanKyverno(cluster: string, obj: K8sObject) {
  const live = liveOf(cluster, obj)
  if (!live) return
  const findings = evaluate(live, kyvernoPolicies(cluster), policyExceptions(cluster))
  const kind = live.metadata.namespace ? "PolicyReport" : "ClusterPolicyReport"
  const existing = all(cluster, kind, live.metadata.namespace).find((o) => o.metadata.name === live.metadata.uid)
  if (!findings.length) {
    if (existing) drop(cluster, existing)
    return
  }
  const body = policyReport(live, findings)
  const report: K8sObject = {
    ...body,
    metadata: { ...body.metadata, uid: existing?.metadata.uid ?? uid(getDb().r), resourceVersion: existing?.metadata.resourceVersion ?? "1", creationTimestamp: existing?.metadata.creationTimestamp ?? new Date().toISOString() },
  }
  if (existing) bump(report)
  put(cluster, report)
  const failed = new Set((existing?.results ?? []).filter((x: { result: string }) => x.result === "fail").map((x: { policy: string; rule: string }) => `${x.policy}/${x.rule}`))
  const ctx = ctxFor(cluster)
  for (const f of findings.filter((f) => f.result === "fail" && !failed.has(`${f.policy.metadata.name}/${f.rule}`))) put(cluster, violationEvent(ctx, f, live))
}

/** The reports controller aggregates a moment after a change. */
function scanKyvernoLater(cluster: string, obj: K8sObject) {
  if (EVALUATED_KINDS.includes(obj.kind) && kyvernoRuns(cluster)) schedule(1500, () => scanKyverno(cluster, obj))
}

/** Policies or exceptions changed: every resource is evaluated again. */
function rescanKyverno(cluster: string) {
  schedule(1500, () => {
    for (const o of all(cluster).filter((o) => EVALUATED_KINDS.includes(o.kind))) scanKyverno(cluster, o)
  })
}

/** A new or changed policy is ready once its webhooks are configured; then background scans apply it. */
function reconcileKyverno(cluster: string, obj: K8sObject) {
  if (isPolicyException(obj)) return rescanKyverno(cluster)
  obj.status = { ...obj.status, conditions: [{ type: "Ready", status: "False", reason: "Pending", message: "policy is not ready yet", lastTransitionTime: new Date().toISOString() }] }
  schedule(1000, () => {
    const live = liveOf(cluster, obj)
    if (!live) return
    live.status = policyStatus(live, new Date().toISOString())
    bump(live)
    rescanKyverno(cluster)
  })
}

// ------------------------------------------------------------------ OpenTelemetry Operator

/** The operator applies a collector a moment later: what it makes of it is made, changed, or taken away where it no longer is. */
function reconcileOtel(cluster: string, obj: K8sObject) {
  if (obj.kind === "Instrumentation") return defaultInstrumentation(obj)
  if (!isCollector(obj)) return
  defaultCollector(obj)
  schedule(800, () => {
    const cr = liveOf(cluster, obj)
    if (!cr || cr.spec.managementState === "unmanaged") return
    const same = (a: K8sObject, b: K8sObject) => a.kind === b.kind && a.metadata.name === b.metadata.name
    const made = madeFor(ctxFor(cluster), cr, 0)
    for (const o of all(cluster, undefined, cr.metadata.namespace).filter((o) => o.metadata.ownerReferences?.some((r) => r.uid === cr.metadata.uid))) {
      if (!made.some((m) => same(m, o))) cascadeDelete(cluster, o)
    }
    for (const m of made) {
      const there = all(cluster, m.kind, m.metadata.namespace).find((o) => same(m, o))
      if (!there) put(cluster, m)
      else if (JSON.stringify(there.spec) !== JSON.stringify(m.spec) && (m.kind !== "Service" || JSON.stringify(there.spec.ports) !== JSON.stringify(m.spec.ports))) {
        there.spec = m.kind === "Service" ? { ...there.spec, ports: m.spec.ports } : m.spec
        there.metadata.generation = (there.metadata.generation ?? 1) + 1
        if (isWorkloadOf(cr, m)) {
          const { "fake.kubernetic.com/fault": _was, ...kept } = there.metadata.annotations ?? {}
          void _was
          there.metadata.annotations = { ...kept, ...m.metadata.annotations }
        }
        bump(there)
      }
      const w = there ?? m
      if (!isWorkloadOf(cr, w)) continue
      if (w.kind === "Deployment") reconcileDeployment(cluster, w)
      else if (w.kind === "StatefulSet") reconcileStatefulSet(cluster, w)
      else rollDaemonSet(cluster, w)
    }
    cr.status ??= {}
    refreshStatuses(cluster)
  })
}

/** Its webhook lets a collector keep its mode only. */
function admitCollector(from: K8sObject, to: K8sObject) {
  if (!isCollector(to) || from.spec?.mode === to.spec?.mode) return
  throw new ApiError(403, "Forbidden", `admission webhook "vopentelemetrycollectorcreateupdatebeta.kb.io" denied the request: the OpenTelemetry Collector mode is set to ${from.spec?.mode}, which does not support modification`)
}

/** A pod on each node, made anew where its template changed. */
function rollDaemonSet(cluster: string, ds: K8sObject) {
  const ctx = ctxFor(cluster)
  const template = ds.spec.template
  const current = (p: K8sObject) => JSON.stringify(p.metadata.annotations) === JSON.stringify(template.metadata.annotations)
  for (const p of ownedBy(cluster, "Pod", ds)) if (!current(p)) drop(cluster, p)
  const on = new Set(ownedBy(cluster, "Pod", ds).map((p) => p.spec.nodeName))
  const fault = ds.metadata.annotations?.["fake.kubernetic.com/fault"]
  for (const node of ctx.nodes.filter((n) => !on.has(n))) {
    startPod(cluster, ds, template, `${ds.metadata.name}-${ctx.r.hash(5)}`, podStateForReplica(fault, 0, 1), node)
  }
}

/** The collectors' own metrics, of those with a ServiceMonitor and a pod running: what each component passes a second, and how full its queues are. */
function fakeCollectors(cluster: string, q: RangeQuery): PromMatrix {
  const matcher = (label: string) => new RegExp(`^(?:${(new RegExp(`${label}=~?"((?:[^"\\\\]|\\\\.)*)"`).exec(q.query)?.[1] ?? ".*").replace(/\\\\/g, "\\")})$`)
  const ns = matcher("namespace")
  const pod = matcher("pod")
  const objs = all(cluster)
  const up = objs.filter((o) => isCollector(o) && o.spec.observability?.metrics?.enableMetrics && ns.test(o.metadata.namespace ?? "") && pod.test(`${o.metadata.name}-collector-0`) && parseInt(o.status?.scale?.statusReplicas ?? "0") > 0)
  const since = (o: K8sObject) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000
  const wobble = (o: K8sObject, what: string, t: number) => 0.9 + 0.2 * noise(`${o.metadata.uid}/${what}/${Math.floor(t / 60)}`)
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  const signals: Signal[] = ["spans", "metric_points", "log_records"]
  if (q.query.includes("otelcol_exporter_queue_size")) {
    const queues = up.flatMap((o) => [...new Map(signals.flatMap((s) => flowsOf(o, "exporters", s, objs)).map((f) => [f.component, f])).values()].map((f) => ({ o, f })))
    return matrix(queues.flatMap(({ o, f }) => seriesOf(q, { namespace: o.metadata.namespace ?? "", exporter: f.component }, (t) => (t < since(o) ? undefined : f.delivered ? 0.02 * wobble(o, "queue", t) : Math.min(1, 0.75 * wobble(o, "queue", t))))))
  }
  const signal = signals.find((s) => q.query.includes(`_${s}`))
  if (!signal) return matrix([])
  const side = q.query.includes("otelcol_receiver_") ? "receivers" : "exporters"
  const failed = q.query.includes("send_failed")
  const flows = up.flatMap((o) => flowsOf(o, side, signal, objs).map((f) => ({ o, f })))
  const value = ({ o, f }: (typeof flows)[number], t: number) => {
    if (t < since(o)) return undefined
    if (q.query.includes("_refused_")) return 0
    return side === "exporters" && f.delivered === failed ? 0 : f.rate * wobble(o, signal, t)
  }
  const by = /by \((receiver|exporter)\)/.exec(q.query)?.[1]
  if (!by) return matrix(seriesOf(q, {}, (t) => sumAt(flows, (x) => value(x, t))))
  return matrix([...new Set(flows.map((x) => x.f.component))].flatMap((c) => seriesOf(q, { [by]: c }, (t) => sumAt(flows.filter((x) => x.f.component === c), (x) => value(x, t)))))
}

// ------------------------------------------------------------------ MetalLB

/** Has MetalLB, where it runs, look again once a Service or something of its own changed. */
function noteMetallb(cluster: string, obj: K8sObject) {
  if (!isMetallb(obj) && !(obj.kind === "Service" && obj.apiVersion === "v1")) return
  if (!all(cluster, "Deployment", METALLB_NS).length) return
  schedule(1500, () => syncMetallb(cluster))
}

function syncMetallb(cluster: string) {
  const ctx = ctxFor(cluster)
  const allocations = allocate(all(cluster))
  for (const a of allocations) {
    const event = (type: "Normal" | "Warning", reason: string, message: string) => put(cluster, makeEvent(ctx, a.svc, type, reason, message, { ageMs: 0, source: "metallb-controller" }))
    if (applyAllocation(a)) {
      bump(a.svc)
      if (a.ip) event("Normal", "IPAllocated", `Assigned IP ["${a.ip}"]`)
    }
    if (a.error && !all(cluster, "Event", a.svc.metadata.namespace).some((e) => e.involvedObject?.uid === a.svc.metadata.uid && e.message === a.error)) event("Warning", "AllocationFailed", a.error)
  }
  // One that no longer is a LoadBalancer gives its address back.
  for (const svc of coreServices(cluster)) if (svc.spec?.type !== "LoadBalancer" && svc.metadata.annotations?.[FROM_POOL] && applyAllocation({ svc })) bump(svc)
  for (const pool of all(cluster, "IPAddressPool").filter(isAddressPool)) {
    const status = addressPoolStatus(pool, allocations)
    if (JSON.stringify(status) === JSON.stringify(pool.status)) continue
    pool.status = status
    bump(pool)
  }
  // What the speakers and FRR report: those that still hold stay, by what they say.
  const says = (o: K8sObject) => JSON.stringify([o.kind, Object.entries(o.status).sort()])
  const wanted = [...serviceStatuses(ctx, all(cluster), allocations), ...sessionStates(ctx, all(cluster))]
  const there = ["ServiceL2Status", "ServiceBGPStatus", "BGPSessionState"].flatMap((kind) => all(cluster, kind))
  const [want, have] = [new Set(wanted.map(says)), new Set(there.map(says))]
  for (const o of there) if (!want.has(says(o))) drop(cluster, o)
  for (const o of wanted) if (!have.has(says(o))) put(cluster, o)
}

/** MetalLB's metrics, and FRR-K8s' for its sessions: what the cluster holds now, each since it was created. */
function fakeMetallb(cluster: string, q: RangeQuery): PromMatrix {
  const created = (o: K8sObject) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity
  const since = (os: K8sObject[], t: number) => os.filter((o) => t >= created(o)).length
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  if (q.query.includes("metallb_allocator_")) {
    const takes = labelMatcher(q.query, "pool") ?? (() => true)
    const share = q.query.includes("/")
    const used = q.query.includes("_in_use_total")
    return matrix(
      all(cluster, "IPAddressPool").filter((p) => isAddressPool(p) && takes(p.metadata.name)).flatMap((p) => {
        const services = coreServices(cluster).filter((s) => s.metadata.annotations?.[FROM_POOL] === p.metadata.name)
        const size = poolSize(p)
        return seriesOf(q, { pool: p.metadata.name }, (t) => (t < created(p) || (share && !size) ? undefined : share ? since(services, t) / size : used ? since(services, t) : size))
      }),
    )
  }
  if (q.query.includes("metallb_speaker_announced")) {
    return matrix(
      [["layer2", "ServiceL2Status"], ["bgp", "ServiceBGPStatus"]].flatMap(([protocol, kind]) => {
        const first = new Map(all(cluster, kind).map((s) => [`${s.status.serviceNamespace}/${s.status.serviceName}`, s]))
        return seriesOf(q, { protocol }, (t) => since([...first.values()], t) || undefined)
      }),
    )
  }
  const takes = labelMatcher(q.query, "peer") ?? (() => true)
  const sessions = all(cluster, "BGPSessionState").filter((s) => takes(s.status.peer))
  if (!sessions.length) return matrix([])
  const up = (s: K8sObject) => s.status.bgpStatus === "Established"
  const nodeOf = (s: K8sObject) => String(s.metadata.ownerReferences?.[0]?.name ?? s.status.node)
  if (q.query.includes("announced_prefixes")) {
    return matrix(sessions.flatMap((s) => seriesOf(q, { pod: nodeOf(s) }, (t) => (t < created(s) ? undefined : up(s) ? since(all(cluster, "ServiceBGPStatus").filter((x) => x.status.node === s.status.node), t) : 0))))
  }
  if (q.query.includes("1 -")) return countSeries(q, (t) => since(sessions.filter((s) => !up(s)), t))
  const by = q.query.includes("by (pod)") ? { label: "pod", of: nodeOf } : { label: "peer", of: (s: K8sObject) => String(s.status.peer) }
  return matrix([...new Set(sessions.map(by.of))].flatMap((v) => seriesOf(q, { [by.label]: v }, (t) => since(sessions.filter((s) => by.of(s) === v && up(s)), t))))
}

// ------------------------------------------------------------------ Strimzi

/** Its operators, a moment after what they watch changed, and then what reads that. */
function reconcileStrimzi(cluster: string, obj: K8sObject) {
  schedule(1500, () => {
    const live = liveOf(cluster, obj)
    if (!live) return
    const before = JSON.stringify([live.metadata.annotations, live.status])
    const { add, remove } = settleStrimzi(ctxFor(cluster), live, all(cluster))
    for (const o of remove) drop(cluster, o)
    for (const o of add) put(cluster, o)
    if (JSON.stringify([live.metadata.annotations, live.status]) !== before || add.length || remove.length) bump(live)
    for (const o of touchedBy(live, all(cluster))) reconcileStrimzi(cluster, o)
  })
}

/** What Extra Metrics says of each topic and the groups reading it, and the operator of the clusters' CAs. */
function fakeStrimzi(cluster: string, q: RangeQuery): PromMatrix {
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  const created = (o: K8sObject) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity
  const inNamespace = labelMatcher(q.query, "resource_namespace") ?? labelMatcher(q.query, "namespace") ?? (() => true)
  const kafkas = all(cluster, "Kafka").filter((k) => isStrimzi(k) && inNamespace(k.metadata.namespace ?? "") && k.status?.clusterId)
  if (q.query.includes("strimzi_certificate_expiration_timestamp_ms")) {
    const named = labelMatcher(q.query, "cluster") ?? (() => true)
    // Made for a year, renewed 30 days before the end.
    const left = (k: K8sObject, t: number) => 365 - ((((t - created(k)) / 86_400) % 335) + 335) % 335
    return matrix(
      kafkas.filter((k) => named(k.metadata.name)).flatMap((k) =>
        q.query.includes("by (type)")
          ? ["cluster-ca", "client-ca"].flatMap((type, i) => seriesOf(q, { type }, (t) => (t < created(k) ? undefined : left(k, t - i * 3 * 86_400))))
          : seriesOf(q, { resource_namespace: k.metadata.namespace!, cluster: k.metadata.name }, (t) => (t < created(k) ? undefined : left(k, t))),
      ),
    )
  }
  const pod = labelMatcher(q.query, "pod") ?? (() => true)
  const exporting = kafkas.filter((k) => k.spec.extraMetrics && all(cluster, "Pod", k.metadata.namespace).some((p) => p.metadata.labels?.["strimzi.io/name"] === `${k.metadata.name}-extra-metrics` && pod(p.metadata.name)))
  const takes = labelMatcher(q.query, "topic") ?? (() => true)
  const topics = all(cluster, "KafkaTopic").filter((o) => isStrimzi(o) && o.status?.topicId && takes(o.status.topicName) && exporting.some((k) => k.metadata.namespace === o.metadata.namespace && k.metadata.name === kafkaOf(o)))
  // Busier by day.
  const rate = (o: K8sObject, t: number) => (t < created(o) ? undefined : (TOPIC_RATE[o.metadata.name] ?? 1) * (0.75 + 0.35 * Math.sin((t / 86_400) * 2 * Math.PI) + 0.2 * noise(`${o.metadata.uid}/${Math.floor(t / 120)}`)))
  if (q.query.includes("kafka_consumergroup_lag")) {
    const reads = topics.flatMap((o) => (TOPIC_GROUPS[o.metadata.name] ?? []).map(([group, lag]) => ({ o, group, lag })))
    const lag = (x: (typeof reads)[number], t: number) => (t < created(x.o) ? undefined : Math.round(x.lag * (0.4 + 0.8 * noise(`${x.group}/${Math.floor(t / 300)}`))))
    if (/sum by \(consumergroup\)/.test(q.query)) return matrix([...new Set(reads.map((x) => x.group))].flatMap((group) => seriesOf(q, { consumergroup: group }, (t) => sumAt(reads.filter((x) => x.group === group), (x) => lag(x, t)))))
    return matrix([...new Set(reads.map((x) => x.o.metadata.namespace!))].flatMap((namespace) => seriesOf(q, { namespace }, (t) => sumAt(reads.filter((x) => x.o.metadata.namespace === namespace), (x) => lag(x, t)))))
  }
  const value = q.query.includes("under_replicated") ? () => 0
    : q.query.includes("in_sync_replica") ? (o: K8sObject, t: number) => (t < created(o) ? undefined : Number(o.spec.partitions) * Number(o.spec.replicas))
    : q.query.includes("oldest_offset") ? (o: K8sObject, t: number) => { const r = rate(o, t); return r && Math.round(r * Math.min(t - created(o), Number(o.spec.config?.["retention.ms"] ?? 604_800_000) / 1000)) }
    : rate
  if (/sum by \(topic\)/.test(q.query)) return matrix(topics.flatMap((o) => seriesOf(q, { topic: o.status.topicName }, (t) => value(o, t))))
  if (/sum by \(namespace\)/.test(q.query)) return matrix([...new Set(topics.map((o) => o.metadata.namespace!))].flatMap((namespace) => seriesOf(q, { namespace }, (t) => sumAt(topics.filter((o) => o.metadata.namespace === namespace), (o) => value(o, t)))))
  return matrix(seriesOf(q, {}, (t) => sumAt(topics, (o) => value(o, t))))
}

// ------------------------------------------------------------------ Longhorn

const longhornOf = (cluster: string, kind: string) => all(cluster, kind, LONGHORN_NS).filter(isLonghorn)
const longhornNamed = (cluster: string, kind: string, name: unknown) => longhornOf(cluster, kind).find((o) => o.metadata.name === name)

/** Its schedulers, once a volume or a node changed: replicas go where there is a node for them. */
function syncLonghorn(cluster: string) {
  if (!all(cluster, "DaemonSet", LONGHORN_NS).length) return
  schedule(1500, () => {
    const ctx = ctxFor(cluster)
    for (const volume of longhornOf(cluster, "Volume")) {
      const before = JSON.stringify([volume.status.robustness, longhornOf(cluster, "Replica").filter((r) => r.spec.volumeName === volume.metadata.name).map((r) => r.spec.nodeID)])
      const { add, remove } = settleVolume(ctx, volume, all(cluster))
      for (const r of remove) drop(cluster, r)
      for (const r of add) put(cluster, r)
      const replicas = longhornOf(cluster, "Replica").filter((r) => r.spec.volumeName === volume.metadata.name)
      if (JSON.stringify([volume.status.robustness, replicas.map((r) => r.spec.nodeID)]) !== before || add.length || remove.length) for (const o of [volume, ...replicas]) bump(o)
    }
    for (const node of settleNodes(all(cluster))) bump(node)
  })
}

/** A volume for a claim of its class that has just been bound. */
function provisionLonghorn(cluster: string, pvc: K8sObject, pv: K8sObject) {
  const ctx = ctxFor(cluster)
  claimVolume(pv)
  const node = ctx.r.pick(ctx.nodes)
  for (const o of makeVolume(ctx, pvc, pv.metadata.name, { replicas: 2, node, ageMs: 0, pods: [] })) put(cluster, o)
  syncLonghorn(cluster)
}

function reconcileLonghorn(cluster: string, obj: K8sObject) {
  switch (obj.kind) {
    case "Volume":
    case "Node":
      return syncLonghorn(cluster)
    case "BackupTarget":
      return schedule(1500, () => {
        checkTarget(obj)
        bump(obj)
      })
    case "Snapshot":
      if (obj.status) return
      return schedule(1500, () => {
        const volume = longhornNamed(cluster, "Volume", obj.spec.volume)
        if (volume?.status.state === "attached") takeSnapshot(obj, volume)
        else obj.status = { readyToUse: false, error: `cannot take snapshot because the volume engine ${obj.spec.volume}-e-0 is not running` }
        bump(obj)
      })
    case "Backup":
      return obj.status ? undefined : runLonghornBackup(cluster, obj)
  }
}

/** A Backup copies its snapshot to the volume's target, where it can be reached. */
function runLonghornBackup(cluster: string, backup: K8sObject) {
  const snapshot = longhornNamed(cluster, "Snapshot", backup.spec.snapshotName)
  const volume = longhornNamed(cluster, "Volume", snapshot?.spec.volume)
  const target = longhornNamed(cluster, "BackupTarget", volume?.spec.backupTargetName)
  if (!snapshot || !volume || !target) return
  let holder = longhornOf(cluster, "BackupVolume").find((b) => b.spec.volumeName === volume.metadata.name)
  if (!holder) put(cluster, (holder = makeBackupVolume(ctxFor(cluster), volume, target, 0)))
  claimBackup(backup, volume, holder)
  schedule(1000, () => {
    backup.status = { state: "InProgress", progress: 40, volumeName: volume.metadata.name, backupTargetName: target.metadata.name, snapshotName: snapshot.metadata.name, snapshotCreatedAt: snapshot.status?.creationTime }
    bump(backup)
  })
  schedule(4000, () => {
    finishBackup(backup, volume, snapshot, target.spec.backupTargetURL, 0, target.status?.available ? "" : `backup target ${target.metadata.name} is not available`)
    noteBackups(volume, holder, all(cluster))
    for (const o of [backup, volume, holder]) bump(o)
  })
}

/** Its managers' metrics: volumes by how they are, what they read and write, the nodes' disks and the targets. */
function fakeLonghorn(cluster: string, q: RangeQuery): PromMatrix {
  const asks = (metric: string) => q.query.includes(metric)
  const created = (o: K8sObject) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  if (asks("longhorn_backup_target_status")) {
    const down = longhornOf(cluster, "BackupTarget").filter((t) => t.spec.backupTargetURL && !t.status?.available)
    return countSeries(q, (t) => down.filter((x) => t >= created(x)).length)
  }
  if (asks("longhorn_node_storage_")) {
    const takes = labelMatcher(q.query, "node") ?? (() => true)
    return matrix(
      longhornOf(cluster, "Node").filter((n) => takes(n.metadata.name)).flatMap((n) => {
        const disk = Object.values(n.status.diskStatus as Record<string, { storageMaximum: number; storageAvailable: number; storageScheduled: number }>)[0]
        // It fills slowly, up to what it holds now.
        const used = (t: number) => (disk.storageMaximum - disk.storageAvailable) * (1 - 0.01 * ((Date.now() / 1000 - t) / 86_400) - 0.004 * noise(`${n.metadata.name}/${Math.floor(t / 900)}`))
        const value = asks("_capacity_bytes")
          ? (t: number) => used(t) / disk.storageMaximum
          : asks("_scheduled_bytes") ? () => disk.storageScheduled : asks("_reservation_bytes") ? () => 16 * 2 ** 30 : used
        return seriesOf(q, { node: n.metadata.name }, (t) => (t < created(n) ? undefined : value(t)))
      }),
    )
  }
  const inNamespace = labelMatcher(q.query, "pvc_namespace") ?? (() => true)
  const named = labelMatcher(q.query, "volume") ?? (() => true)
  const volumes = longhornOf(cluster, "Volume").filter((v) => named(v.metadata.name) && inNamespace(String(v.status.kubernetesStatus?.namespace ?? "")))
  if (asks("longhorn_volume_robustness")) {
    const takes = labelMatcher(q.query, "state") ?? (() => true)
    // Healthy until it was degraded.
    const was = (v: K8sObject, t: number) => (v.status.robustness === "degraded" && t < Date.parse(v.status.lastDegradedAt) / 1000 ? "healthy" : v.status.robustness)
    return countSeries(q, (t) => volumes.filter((v) => t >= created(v) && takes(was(v, t))).length)
  }
  if (!volumes.length) return matrix([])
  if (asks("longhorn_volume_actual_size_bytes")) {
    return matrix(seriesOf(q, {}, (t) => sumAt(volumes, (v) => (t < created(v) ? undefined : v.status.actualSize * Math.max(0.2, 1 - 0.02 * ((Date.now() / 1000 - t) / 86_400))))))
  }
  const writes = asks("_write_")
  const base = asks("_iops") ? (writes ? 42 : 12) : asks("_latency") ? (writes ? 0.0031 : 0.0009) : writes ? 900_000 : 260_000
  const load = (v: K8sObject, t: number) => (t < created(v) || v.status.state !== "attached" ? undefined : base * (0.6 + 0.8 * noise(`${v.metadata.name}/${writes}/${base}/${Math.floor(t / 120)}`)))
  return matrix(seriesOf(q, {}, (t) => sumAt(volumes, (v) => load(v, t))))
}

// ------------------------------------------------------------------ Cluster API

const workloadClusters = (cluster: string) => all(cluster, "Cluster").filter(isClusterApi)

/** Its controllers, over every workload cluster, again while machines are on their way. */
function syncClusterApi(cluster: string) {
  schedule(2000, () => {
    if (!all(cluster, "Deployment", CAPI_NS).length) return
    let busy = false
    for (const c of workloadClusters(cluster)) {
      const mine = () => all(cluster, undefined, c.metadata.namespace).filter((o) => o === c || o.metadata.labels?.["cluster.x-k8s.io/cluster-name"] === c.metadata.name)
      const was = new Map(mine().map((o) => [o, JSON.stringify([o.spec, o.status])]))
      const step = settleWorkloadCluster(ctxFor(cluster), c, all(cluster))
      for (const o of step.remove) drop(cluster, o)
      for (const o of step.add) put(cluster, o)
      for (const o of mine()) if (was.has(o) && was.get(o) !== JSON.stringify([o.spec, o.status])) bump(o)
      busy ||= step.busy
    }
    if (busy) syncClusterApi(cluster)
  })
}

/** Its managers' metrics: whether each workload cluster is connected, and what they fail to reconcile. */
function fakeClusterApi(cluster: string, q: RangeQuery): PromMatrix {
  if (q.query.includes("capi_reconcile_total")) {
    const stuck = all(cluster, "Machine").filter((m) => isClusterApi(m) && m.status?.phase !== "Running")
    return { resultType: "matrix", result: stuck.length ? seriesOf(q, { controller: "machine" }, (t) => (t < Date.parse(stuck[0].metadata.creationTimestamp!) / 1000 ? undefined : 1 + Math.round(3 * noise(`capi/${Math.floor(t / 300)}`)))) : [] }
  }
  // kube-state-metrics' of the sets of machines, under the config Cluster API maintains for it.
  const count = /capi_(kubeadmcontrolplane|machinedeployment)_(spec_replicas|status_replicas_available)\b/.exec(q.query)
  if (count) {
    const ns = labelMatcher(q.query, "namespace") ?? (() => true)
    const named = labelMatcher(q.query, "name") ?? (() => true)
    const of = labelMatcher(q.query, "cluster_name") ?? (() => true)
    const clusterOf = (o: K8sObject) => o.spec?.clusterName ?? o.metadata.labels?.["cluster.x-k8s.io/cluster-name"] ?? ""
    const sets = all(cluster, count[1] === "machinedeployment" ? "MachineDeployment" : "KubeadmControlPlane").filter((o) => ns(o.metadata.namespace!) && named(o.metadata.name) && of(clusterOf(o)))
    const counted = (o: K8sObject) => Number((count[2] === "spec_replicas" ? o.spec?.replicas : o.status?.availableReplicas) ?? 0)
    // A set is as it is now, and had its machines a few minutes after it was made.
    const at = (o: K8sObject, t: number) => {
      const age = t - Date.parse(o.metadata.creationTimestamp!) / 1000
      return age < 0 ? undefined : count[2] === "spec_replicas" || age > 240 ? counted(o) : 0
    }
    return { resultType: "matrix", result: sets.flatMap((o) => seriesOf(q, q.query.startsWith("max by (name)") ? { name: o.metadata.name } : {}, (t) => at(o, t))) }
  }
  const down = (c: K8sObject) => c.status?.conditions?.some((x: { type: string; status: string }) => x.type === "RemoteConnectionProbe" && x.status === "False")
  const inNamespace = labelMatcher(q.query, "cluster_namespace") ?? (() => true)
  const named = labelMatcher(q.query, "cluster_name") ?? (() => true)
  const clusters = workloadClusters(cluster).filter((c) => inNamespace(c.metadata.namespace!) && named(c.metadata.name))
  const there = (c: K8sObject, t: number) => t >= Date.parse(c.metadata.creationTimestamp!) / 1000
  if (q.query.includes("count(")) return countSeries(q, (t) => clusters.filter((c) => there(c, t) && down(c)).length)
  return { resultType: "matrix", result: clusters.flatMap((c) => seriesOf(q, {}, (t) => (there(c, t) ? (down(c) ? 0 : 1) : undefined))) }
}

// ------------------------------------------------------------------ Knative

/** Sets a status, telling watchers only when it says something new. */
function setKnativeStatus(o: K8sObject, change: () => void) {
  const before = JSON.stringify([o.status, o.metadata.labels])
  change()
  if (JSON.stringify([o.status, o.metadata.labels]) !== before) bump(o)
}

/** Serving's controllers: a revision for each new template, its Deployment, and the traffic between them. */
function reconcileKnativeService(cluster: string, svc: K8sObject) {
  const ctx = ctxFor(cluster)
  const now = new Date().toISOString()
  defaultKnative(svc)
  let [configuration] = ownedBy(cluster, "Configuration", svc)
  let [route] = ownedBy(cluster, "Route", svc)
  if (!configuration || !route) {
    ;({ configuration, route } = partsOf(ctx, svc, 0))
    put(cluster, configuration)
    put(cluster, route)
  }
  if (JSON.stringify(route.spec.traffic) !== JSON.stringify(svc.spec.traffic)) {
    route.spec.traffic = structuredClone(svc.spec.traffic)
    route.metadata.generation = (route.metadata.generation ?? 1) + 1
    bump(route)
  }
  const [newest] = revisionsOf(svc, all(cluster))
  if (!isOfTemplate(newest, svc)) {
    configuration.spec.template = structuredClone(svc.spec.template)
    const rev = makeRevision(ctx, svc, configuration, newest ? generationOf(newest) + 1 : 1, 0)
    configuration.metadata.generation = generationOf(rev)
    bump(configuration)
    rev.status = revisionStatus(rev, undefined, now)
    put(cluster, rev)
    put(cluster, makeEvent(ctx, configuration, "Normal", "Created", `Created Revision "${rev.metadata.name}"`, { ageMs: 0, source: "configuration-controller" }))
    if (!isMissingImage(rev.spec.containers[0].image)) {
      const deploy = revisionDeployment(ctx, rev, Math.max(1, Number(rev.metadata.annotations?.["autoscaling.knative.dev/min-scale"] ?? 0)), 0)
      put(cluster, deploy)
      reconcileDeployment(cluster, deploy)
      // Up once its pods are, which take a few seconds.
      schedule(5000, () => {
        const [live, live_] = [liveOf(cluster, svc), liveOf(cluster, rev)]
        if (!live || !live_) return
        setKnativeStatus(live_, () => (live_.status = revisionStatus(live_, Number(deploy.spec.replicas), new Date().toISOString())))
        reconcileKnativeService(cluster, live)
      })
    }
  }
  const revisions = revisionsOf(svc, all(cluster))
  const before = new Map([svc, configuration, route, ...revisions].map((o) => [o, JSON.stringify([o.status, o.metadata.labels])]))
  knativeServiceStatus(svc, configuration, route, revisions, now)
  for (const [o, was] of before) if (JSON.stringify([o.status, o.metadata.labels]) !== was) bump(o)
}

/** Eventing's controllers look again at every broker, then at every trigger: what one sends to may have come or gone. */
function syncEventing(cluster: string) {
  const now = new Date().toISOString()
  for (const o of [...all(cluster, "Broker").filter(isBroker), ...all(cluster, "Trigger").filter(isTrigger)]) {
    defaultKnative(o)
    setKnativeStatus(o, () => (o.status = isBroker(o) ? brokerStatus(o, all(cluster), now) : triggerStatus(o, all(cluster), now)))
  }
}

/** Has Knative, where it runs, look again at what changed: its own objects, and what a broker or a trigger names. */
function noteKnative(cluster: string, obj: K8sObject) {
  if (!isKnative(obj) && obj.kind !== "Service" && obj.kind !== "ConfigMap") return
  if (all(cluster, "Broker").some(isBroker)) schedule(1200, () => syncEventing(cluster))
}

/** Knative's autoscaler's and brokers' metrics, summed by the labels the query names. */
function fakeKnative(cluster: string, q: RangeQuery): PromMatrix {
  const raw: { labels: Record<string, string>; at: (t: number) => number | undefined }[] = []
  const created = (o: K8sObject) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity
  /** Busier by day than by night, each in its own time, from 0 to 1. */
  const load = (key: string, t: number) => 0.5 + 0.5 * Math.sin(((t + rng(key).int(0, 6 * 3600)) / 86_400) * 2 * Math.PI) * (0.8 + 0.2 * Math.sin(t / 900))
  if (q.query.includes("kn_revision_")) {
    for (const rev of all(cluster, "Revision").filter(isRevision)) {
      const pods = Number(rev.status?.actualReplicas ?? NaN)
      if (Number.isNaN(pods)) continue
      const { name, namespace = "", labels = {} } = rev.metadata
      const max = Number(rev.metadata.annotations?.["autoscaling.knative.dev/max-scale"] ?? 5)
      const min = Number(rev.metadata.annotations?.["autoscaling.knative.dev/min-scale"] ?? 0)
      const routed = labels["serving.knative.dev/routingState"] === "active"
      // As it is now at the end; before, by its load, scaled to zero while that is low.
      const at = (t: number) => (t < created(rev) ? undefined : t > Date.now() / 1000 - 300 ? pods : !routed ? min : Math.max(min, Math.floor(load(name, t) * Math.min(max, pods + 2))))
      raw.push({
        labels: { k8s_namespace_name: namespace, kn_service_name: labels["serving.knative.dev/service"], kn_configuration_name: labels["serving.knative.dev/configuration"], kn_revision_name: name },
        at: q.query.includes("_concurrency_target") ? (t) => (at(t) === undefined ? undefined : 70) : q.query.includes("_concurrency_stable") ? (t) => ((n) => n && Math.round(70 * load(`${name}/c`, t) * 10) / 10)(at(t)) : at,
      })
    }
  } else {
    const delivery = (o: K8sObject, code: string, type: string, to: string, rate: number) => {
      const slow = q.query.includes("_duration_seconds_sum")
      raw.push({
        labels: { kn_broker_namespace: o.metadata.namespace!, kn_broker_name: o.spec.broker, cloudevents_type: type, messaging_destination_name: to, http_response_status_code: code },
        at: (t) => (t < created(o) ? undefined : rate * (0.2 + load(type, t)) * (slow ? 0.04 + 0.03 * load(to, t) : 1)),
      })
    }
    const events = { "io.acme.order.paid": 0.6, "io.acme.product.updated": 2.4, "io.acme.basket.changed": 5 }
    const ready = (o: K8sObject) => conditionOf(o, "Ready") === "True"
    for (const tr of all(cluster, "Trigger").filter((o) => isTrigger(o) && ready(o))) {
      const only = tr.spec.filter?.attributes?.type
      for (const [type, rate] of Object.entries(events)) {
        if (only && only !== type) continue
        const to = `trigger:${tr.metadata.name}.${tr.metadata.namespace}`
        delivery(tr, "200", type, to, rate)
        // A subscriber that turns some away, as the one starting from zero does.
        if (tr.spec.subscriber?.ref?.name === "receipts") delivery(tr, "503", type, to, rate * 0.06)
      }
    }
  }
  const asked = [...new Set(raw.flatMap((s) => Object.keys(s.labels)))].flatMap((label) => ((takes) => (takes ? [{ label, takes }] : []))(labelMatcher(q.query, label)))
  const kept = raw.filter((s) => asked.every(({ label, takes }) => takes(s.labels[label] ?? "")))
  const by = /\bby \(([^)]*)\)/.exec(q.query)?.[1].split(",").map((l) => l.trim()) ?? []
  const groups = new Map<string, typeof raw>()
  for (const s of kept) ((k) => groups.set(k, [...(groups.get(k) ?? []), s]))(JSON.stringify(by.map((l) => s.labels[l] ?? "")))
  const average = q.query.includes("_duration_seconds_sum")
  const rates = average ? fakeKnative(cluster, { ...q, query: q.query.split(" / ")[1] }).result : []
  return {
    resultType: "matrix",
    result: [...groups.values()].flatMap((of, i) => {
      const count = new Map(rates[i]?.values)
      return seriesOf(q, Object.fromEntries(by.map((l) => [l, of[0].labels[l] ?? ""])), (t) => ((v) => (average && v !== undefined ? v / Number(count.get(t) ?? NaN) : v))(sumAt(of, (s) => s.at(t))))
    }),
  }
}

// ------------------------------------------------------------------ Gatekeeper

const constraintsOf = (cluster: string) => all(cluster).filter(isConstraint)

/** Its webhook: what a constraint in `deny` turns away. And MetalLB's, Longhorn's, Knative's and Cluster API's, for their own types. */
function admitGatekeeper(cluster: string, obj: K8sObject) {
  const refused = metallbDenial(obj, all(cluster)) ?? longhornDenial(obj, all(cluster)) ?? knativeDenial(obj, liveOf(cluster, obj)) ?? clusterApiDenial(obj, all(cluster))
  if (refused) throw new ApiError(403, "Forbidden", refused)
  const why = gatekeeperDenial(obj, constraintsOf(cluster))
  if (why) throw new ApiError(403, "Forbidden", why)
}

/** An audit of the constraints: sooner than its once a minute, so a change shows. */
function auditGatekeeper(cluster: string) {
  schedule(2500, () => {
    const objs = all(cluster)
    const at = new Date().toISOString()
    for (const c of objs.filter(isConstraint)) {
      c.status = auditStatus(c, objs, gatekeeperPods(objs), at)
      bump(c)
    }
  })
}

/** A template is compiled, and its constraint kind served from then on. */
function reconcileGatekeeper(cluster: string, obj: K8sObject) {
  if (isConstraint(obj)) return auditGatekeeper(cluster)
  schedule(800, () => {
    const live = liveOf(cluster, obj)
    if (!live) return
    live.status = templateStatus(live, gatekeeperPods(all(cluster)))
    const r = getDb().r
    const made = constraintCrd(live, { name: "", uid: uid(r), resourceVersion: "1", generation: 1, creationTimestamp: new Date().toISOString() })
    if (live.status.created && !all(cluster, "CustomResourceDefinition").some((c) => c.metadata.name === made.metadata.name)) {
      put(cluster, made)
      bump(made)
      // What the status controller finds next: the types the cluster serves.
      const known = all(HUB_CLUSTER, "Cluster").find((c) => isIdpCluster(c) && c.metadata.name === cluster)
      if (known) bump(known)
    }
    bump(live)
  })
}

/** What its pods count, as Prometheus has it: violations and constraints by enforcement, templates, requests answered and audits. */
function fakeGatekeeper(cluster: string, q: RangeQuery): PromMatrix {
  const constraints = constraintsOf(cluster)
  const templates = all(cluster, "ConstraintTemplate").filter(isConstraintTemplate)
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  if (!templates.length) return matrix([])
  const has = (metric: string) => q.query.includes(metric)
  const key = (t: number, every: number) => `${cluster}/gatekeeper/${Math.floor(t / every)}`
  if (has("gatekeeper_violations")) {
    // A few more in the past, fixed since.
    const at = (cs: K8sObject[]) => (t: number) => {
      const now = cs.reduce((n, c) => n + (c.status?.totalViolations ?? 0), 0)
      const ago = Date.now() / 1000 - t
      return now + (now && ago > 1800 ? Math.round(3 * noise(key(t, 7200))) : 0)
    }
    if (!has("by (enforcement_action)")) return matrix(seriesOf(q, {}, at(constraints)))
    const actions = [...new Set(constraints.map((c) => String(c.spec?.enforcementAction ?? "deny")))].sort()
    return matrix(actions.flatMap((a) => seriesOf(q, { enforcement_action: a }, (t) => at(constraints.filter((c) => (c.spec?.enforcementAction ?? "deny") === a))(t) || undefined)))
  }
  if (has("gatekeeper_constraint_templates")) return countSeries(q, () => templates.filter((t) => !t.status?.created).length)
  // Leases and statuses are most of what a cluster writes, so requests come steadily.
  if (has("gatekeeper_validation_request_count_total")) {
    const checked = (t: number) => Math.round(q.step * (0.6 + 0.5 * noise(key(t, 1800))))
    const denies = constraints.some((c) => c.spec?.enforcementAction === "deny")
    return countSeries(q, has('="deny"') ? (t) => (denies && noise(key(t, 3600)) > 0.8 ? 1 : 0) : checked)
  }
  if (has("gatekeeper_validation_request_duration_seconds")) return matrix(seriesOf(q, {}, (t) => 0.004 + 0.012 * noise(key(t, 900))))
  if (has("gatekeeper_audit_duration_seconds")) return matrix(seriesOf(q, {}, (t) => (AUDIT_MS / 1000) * (0.03 + 0.02 * noise(key(t, 1800)))))
  return matrix([])
}

// ------------------------------------------------------------------ Argo Rollouts

/** How long the demo takes over a step, a timed pause and an analysis: sooner than theirs, so it shows. */
const ROLLOUT_STEP_MS = 2500
const ROLLOUT_PAUSE_MS = 15_000
const ANALYSIS_MS = 8000

function scaleReplicaSet(cluster: string, rs: K8sObject, replicas: number) {
  rs.spec.replicas = replicas
  const pods = ownedBy(cluster, "Pod", rs)
  for (const p of pods.slice(replicas)) drop(cluster, p)
  for (let i = pods.length; i < replicas; i++) startPod(cluster, rs, rs.spec.template, `${rs.metadata.name}-${getDb().r.hash(5)}`, "Running")
}

/** Its counts, as its pods come and go. */
function refreshRollout(cluster: string, ro: K8sObject) {
  if (!ro.status) return
  const before = JSON.stringify(ro.status)
  countReplicas(ro, ownedBy(cluster, "ReplicaSet", ro).map((rs) => ({ rs, pods: ownedBy(cluster, "Pod", rs) })))
  if (JSON.stringify(ro.status) !== before) bump(ro)
}

/**
 * Its controller: makes the ReplicaSet of a new template, then takes it
 * through the strategy, a move at a time (`advance`), reading what the user
 * writes in the status as the real one does.
 */
function reconcileRollout(cluster: string, ro: K8sObject) {
  if (!ro.spec?.template) return
  const ctx = ctxFor(cluster)
  const hash = hashOf(ro)
  const sets = ownedBy(cluster, "ReplicaSet", ro)
  const s = (ro.status ??= { canary: {}, blueGreen: {} })
  s.observedGeneration = String(ro.metadata.generation ?? 1)
  if (s.currentPodHash !== hash) {
    const known = sets.find((x) => x.metadata.labels?.[HASH_LABEL] === hash)
    const revision = Math.max(0, ...sets.map((x) => Number(x.metadata.annotations?.[REVISION] ?? 0))) + 1
    ro.metadata.annotations = { ...ro.metadata.annotations, [REVISION]: String(revision) }
    if (known) known.metadata.annotations = { ...known.metadata.annotations, [REVISION]: String(revision) }
    else {
      put(cluster, rolloutReplicaSet(ctx, ro, revision, 0, 0))
      put(cluster, makeEvent(ctx, ro, "Normal", "RolloutUpdated", `Rollout updated to revision ${revision}`, { ageMs: 0, source: "rollouts-controller" }))
    }
    s.currentPodHash = hash
    s.stableRS ??= hash
    // The stable version again (an undo of what isn't promoted): nothing to go through.
    if (ro.spec.strategy?.canary?.steps) s.currentStepIndex = hash === s.stableRS ? ro.spec.strategy.canary.steps.length : 0
    for (const k of ["abort", "abortedAt", "promoteFull", "pauseConditions", "controllerPause", "message"]) delete s[k]
  }
  if (ro.spec.restartAt && s.restartedAt !== ro.spec.restartAt) {
    s.restartedAt = ro.spec.restartAt
    for (const rs of ownedBy(cluster, "ReplicaSet", ro)) {
      for (const p of ownedBy(cluster, "Pod", rs)) drop(cluster, p)
    }
  }
  advance(cluster, ro)
}

/** One move of a Rollout's, from where its status says it is; the next is scheduled where nothing holds it. */
function advance(cluster: string, ro: K8sObject) {
  const s = ro.status!
  const sets = ownedBy(cluster, "ReplicaSet", ro)
  const want = Number(ro.spec.replicas ?? 1)
  const next = sets.find((x) => x.metadata.labels?.[HASH_LABEL] === s.currentPodHash)
  const stable = sets.find((x) => x.metadata.labels?.[HASH_LABEL] === s.stableRS)
  if (!next || !stable) return
  const revision = ro.metadata.annotations?.[REVISION] ?? "1"
  const canary = ro.spec.strategy?.canary
  const split = (onNew: number, onStable: number) => {
    for (const rs of sets) scaleReplicaSet(cluster, rs, rs === next ? onNew : rs === stable ? onStable : 0)
    refreshRollout(cluster, ro)
  }
  const weigh = (weight: number) => {
    const name = canary?.trafficRouting?.plugins?.[GATEWAY_PLUGIN]?.httpRoute
    const route = name && all(cluster, "HTTPRoute", ro.metadata.namespace).find((o) => o.metadata.name === name)
    if (route) {
      weighRoute(route, ro, weight)
      bump(route)
    }
    if (canary?.trafficRouting) s.canary = { ...s.canary, weights: { canary: { weight, podTemplateHash: s.currentPodHash }, stable: { weight: 100 - weight, podTemplateHash: s.stableRS } } }
  }
  const say = (phase: string, message?: string) => {
    s.phase = phase
    if (message) s.message = message
    else delete s.message
  }
  const resumed = () => {
    delete s.controllerPause
    delete s.pauseConditions
  }
  /** Moves on after a while, unless something else moved it meanwhile. */
  const later = (ms: number, move: (live: K8sObject) => void) => {
    const at = `${s.currentPodHash}/${s.currentStepIndex}/${s.abort}/${s.promoteFull}/${JSON.stringify(s.pauseConditions)}`
    schedule(ms, () => {
      const live = liveOf(cluster, ro)
      const l = live?.status
      if (!live || !l || `${l.currentPodHash}/${l.currentStepIndex}/${l.abort}/${l.promoteFull}/${JSON.stringify(l.pauseConditions)}` !== at || live.spec.paused) return
      move(live)
      advance(cluster, live)
      bump(live)
    })
  }
  const finish = () => {
    s.stableRS = s.currentPodHash
    delete s.promoteFull
    resumed()
    if (canary?.steps) s.currentStepIndex = canary.steps.length
    if (ro.spec.strategy?.blueGreen) {
      s.blueGreen = { activeSelector: s.currentPodHash, previewSelector: s.currentPodHash }
      pointService(cluster, ro, ro.spec.strategy.blueGreen.activeService, s.currentPodHash)
    }
    for (const rs of sets) scaleReplicaSet(cluster, rs, rs === next ? want : 0)
    weigh(0)
    refreshRollout(cluster, ro)
    say("Healthy")
  }

  if (s.currentPodHash === s.stableRS) return finish()
  if (s.abort) {
    resumed()
    s.abortedAt ??= new Date().toISOString()
    if (canary?.steps) s.currentStepIndex = 0
    split(0, want)
    weigh(0)
    if (s.phase !== "Degraded") say("Degraded", abortMessage(revision))
    return
  }
  delete s.abortedAt
  if (ro.spec.paused) return say("Paused", "manually paused")
  if (s.promoteFull) return finish()

  if (!canary) {
    split(want, want)
    const bg = ro.spec.strategy?.blueGreen ?? {}
    s.blueGreen = { activeSelector: s.stableRS, previewSelector: s.currentPodHash }
    if (bg.previewService) pointService(cluster, ro, bg.previewService, s.currentPodHash)
    // Its pause was cleared: that is the promotion.
    if (s.controllerPause && !s.pauseConditions) return finish()
    if (s.controllerPause) return
    say("Progressing", "active service cutover pending")
    if (bg.autoPromotionEnabled === false) {
      return later(ROLLOUT_STEP_MS * 2, (live) => Object.assign(live.status!, { controllerPause: true, pauseConditions: [{ reason: "BlueGreenPause", startTime: new Date().toISOString() }], phase: "Paused", message: "BlueGreenPause" }))
    }
    return later(ROLLOUT_STEP_MS * 2, (live) => Object.assign(live.status!, { controllerPause: true }))
  }

  const steps: { setWeight?: number; pause?: { duration?: string | number }; analysis?: { templates?: { templateName: string; clusterScope?: boolean }[] } }[] = canary.steps ?? []
  const index = Number(s.currentStepIndex ?? 0)
  if (index >= steps.length) return finish()
  const weight = weightAt(ro, index)
  const onNew = Math.ceil((want * weight) / 100)
  split(onNew, canary.trafficRouting ? want : want - onNew)
  weigh(weight)
  const step = steps[index]
  const goOn = (live: K8sObject) => {
    delete live.status!.controllerPause
    delete live.status!.pauseConditions
    live.status!.currentStepIndex = index + 1
  }
  if (step.pause) {
    if (s.controllerPause && !s.pauseConditions) {
      goOn(ro)
      return advance(cluster, ro)
    }
    if (s.pauseConditions) return
    Object.assign(s, { controllerPause: true, pauseConditions: [{ reason: "CanaryPauseStep", startTime: new Date().toISOString() }] })
    say("Paused", "CanaryPauseStep")
    if (step.pause.duration) later(ROLLOUT_PAUSE_MS, goOn)
    return
  }
  // One from before a skip: this step holds nothing.
  resumed()
  say("Progressing", "more replicas need to be updated")
  if (!step.analysis) return later(ROLLOUT_STEP_MS, goOn)
  const named = step.analysis.templates?.[0]
  const template = named && all(cluster, named.clusterScope ? "ClusterAnalysisTemplate" : "AnalysisTemplate", named.clusterScope ? undefined : ro.metadata.namespace).find((o) => o.metadata.name === named.templateName)
  if (!template) return say("Degraded", `InvalidSpec: The Rollout "${ro.metadata.name}" is invalid: spec.strategy.canary.steps[${index}].analysis.templates: Invalid value: "${named?.templateName ?? ""}": AnalysisTemplate '${named?.templateName ?? ""}' not found`)
  const name = `${ro.metadata.name}-${s.currentPodHash}-${revision}-${index}`
  // One of the same step was retried: it is numbered on.
  const again = all(cluster, "AnalysisRun", ro.metadata.namespace).filter((o) => o.metadata.name.startsWith(name))
  if (again.some((o) => o.status?.phase === "Running")) return
  const run = analysisRun(ctxFor(cluster), ro, again.length ? `${name}.${again.length}` : name, template, { ...ro.spec.selector.matchLabels, "rollout-type": "Step", "step-index": String(index), [HASH_LABEL]: s.currentPodHash }, 0)
  put(cluster, run)
  schedule(ANALYSIS_MS, () => {
    const live = liveOf(cluster, run)
    if (live?.status?.phase !== "Running") return
    finishAnalysis(live, true, new Date().toISOString())
    bump(live)
  })
  later(ANALYSIS_MS, goOn)
}

/** A blue-green Service sends to one version, by its pods' hash. */
function pointService(cluster: string, ro: K8sObject, name: string, hash: string) {
  const svc = coreServices(cluster, ro.metadata.namespace).find((o) => o.metadata.name === name)
  if (!svc || svc.spec.selector?.[HASH_LABEL] === hash) return
  svc.spec.selector = { ...svc.spec.selector, [HASH_LABEL]: hash }
  bump(svc)
}

/** An AnalysisRun or Experiment told to stop ends as what it has so far says. */
function terminateAnalysis(cluster: string, obj: K8sObject) {
  if (!obj.spec?.terminate || (obj.status?.phase && obj.status.phase !== "Running")) return
  schedule(1000, () => {
    const live = liveOf(cluster, obj)
    if (!live) return
    live.status = { ...live.status, phase: "Successful", message: isAnalysisRun(live) ? "Run Terminated" : "Experiment terminated early", completedAt: new Date().toISOString() }
    bump(live)
  })
}

/** What its controller exports: Rollouts and analysis runs by phase, and a Rollout's replicas. */
function fakeRollouts(cluster: string, q: RangeQuery): PromMatrix {
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  const inNs = labelMatcher(q.query, "exported_namespace") ?? (() => true)
  const named = labelMatcher(q.query, "name") ?? (() => true)
  const rollouts = all(cluster, "Rollout").filter(isRollout)
  if (!rollouts.length) return matrix([])
  const since = (o: K8sObject) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity
  /** When it left its last phase: until then, it was as it should be. */
  const changed = (o: K8sObject) => Date.parse(o.status?.abortedAt ?? o.status?.pauseConditions?.[0]?.startTime ?? "") / 1000 || -Infinity
  const phaseOf = (o: K8sObject) => (isAnalysisRun(o) ? o.status?.phase : ({ Healthy: "Completed", Degraded: "Abort" }[String(o.status?.phase)] ?? o.status?.phase))
  const metric = /rollout_info_replicas_(desired|available|updated)/.exec(q.query)?.[1]
  if (metric) {
    const ro = rollouts.find((o) => inNs(o.metadata.namespace ?? "") && named(o.metadata.name))
    if (!ro) return matrix([])
    const want = Number(ro.spec.replicas ?? 1)
    const now = { desired: want, available: Number(ro.status?.availableReplicas ?? 0), updated: Number(ro.status?.updatedReplicas ?? 0) }[metric as "desired"]
    return matrix(seriesOf(q, {}, (t) => (t < since(ro) ? undefined : t < changed(ro) ? want : now)))
  }
  const runs = q.query.includes("analysis_run_info")
  const objects = (runs ? all(cluster, "AnalysisRun") : rollouts).filter((o) => inNs(o.metadata.namespace ?? ""))
  const asked = labelMatcher(q.query, "phase") ?? (() => true)
  const phaseAt = (o: K8sObject, t: number) => (t < since(o) ? undefined : !runs && t < changed(o) ? "Completed" : phaseOf(o))
  const count = (phase: (p: string) => boolean) => (t: number) => objects.filter((o) => ((p) => p !== undefined && phase(p))(phaseAt(o, t))).length
  if (!q.query.includes("by (phase)")) return countSeries(q, count(asked))
  const phases = [...new Set(objects.map(phaseOf))].filter((p): p is string => !!p && asked(p)).sort()
  return matrix(phases.flatMap((phase) => seriesOf(q, { phase }, (t) => count((p) => p === phase)(t) || undefined)))
}

// ------------------------------------------------------------------ Tekton

const tektonOf = (cluster: string, kind: string, ns: string | undefined, name: string) => all(cluster, kind, ns).find((o) => isTekton(o) && o.metadata.name === name)
const taskRunsOf = (cluster: string, run: K8sObject) => ownedBy(cluster, "TaskRun", run)

function tektonEvent(cluster: string, obj: K8sObject, type: "Normal" | "Warning", reason: string, message: string) {
  put(cluster, makeEvent(ctxFor(cluster), obj, type, reason, message, { ageMs: 0, source: `${obj.kind}` }))
}

/** Its controller, for a run made, cancelled or let start. */
function reconcileTekton(cluster: string, obj: K8sObject) {
  const now = new Date().toISOString()
  if (isPipelineRun(obj)) {
    obj.spec = { taskRunTemplate: { serviceAccountName: "default" }, timeouts: { pipeline: "1h0m0s" }, ...obj.spec }
    if (obj.spec.pipelineRef?.name) obj.metadata.labels = { ...obj.metadata.labels, "tekton.dev/pipeline": obj.spec.pipelineRef.name }
    schedule(400, () => advanceRun(cluster, obj))
  } else if (isTaskRun(obj)) {
    if (isOver(obj)) return
    if (obj.spec.status === "TaskRunCancelled" && obj.status) return schedule(600, () => stopTask(cluster, obj, false))
    if (obj.status) return
    const task = tektonOf(cluster, "Task", obj.metadata.namespace, obj.spec.taskRef?.name ?? "")
    if (!task) return refuse(obj, now, "TaskRunResolutionFailed", `failed to get task: tasks.tekton.dev "${obj.spec.taskRef?.name}" not found`)
    runTask(cluster, undefined, obj, { name: task.metadata.name, task, member: "" })
  }
}

/** Starts a task, which ends well after a few seconds: nothing the demo starts is made to fail. */
function runTask(cluster: string, owner: K8sObject | undefined, given: K8sObject | undefined, t: { name: string; task: K8sObject; member: string }) {
  const { taskRun, pod } = startTask(ctxFor(cluster), owner, given, t, 0)
  put(cluster, taskRun)
  put(cluster, pod)
  tektonEvent(cluster, taskRun, "Normal", "Started", "")
  schedule(4000 + 2500 * t.task.spec.steps.length, () => {
    const live = liveOf(cluster, taskRun)
    const p = liveOf(cluster, pod)
    if (!live || !p || isOver(live)) return
    endTask(live, p, new Date().toISOString())
    bump(live)
    bump(p)
    tektonEvent(cluster, live, "Normal", "Succeeded", "All Steps have completed executing")
    const run = owner && liveOf(cluster, owner)
    if (run) advanceRun(cluster, run)
  })
}

/** Cancels a task that runs: its pod is deleted, as its controller does. */
function stopTask(cluster: string, taskRun: K8sObject, byRun: boolean) {
  const live = liveOf(cluster, taskRun)
  if (!live || isOver(live)) return
  cancelTask(live, new Date().toISOString(), byRun)
  bump(live)
  for (const p of ownedBy(cluster, "Pod", live)) cascadeDelete(cluster, p)
  const run = byRun ? undefined : controllerOf(cluster, live)
  if (run) advanceRun(cluster, run)
}

/** Takes a run a step on: what `nextOf` says is next. */
function advanceRun(cluster: string, obj: K8sObject) {
  const run = liveOf(cluster, obj)
  if (!run || isOver(run)) return
  const now = new Date().toISOString()
  const told = run.spec.status
  if (told === "PipelineRunPending") {
    if (!run.status) (setRun(run, "Unknown", "PipelineRunPending", `PipelineRun "${run.metadata.name}" is pending`, now), bump(run))
    return
  }
  const ns = run.metadata.namespace
  const name = run.spec.pipelineRef?.name ?? run.metadata.name
  const pipeline = run.spec.pipelineSpec ? { ...run, kind: "Pipeline", spec: run.spec.pipelineSpec } : tektonOf(cluster, "Pipeline", ns, name)
  const end = (type: "Normal" | "Warning") => (bump(run), tektonEvent(cluster, run, type, type === "Normal" ? "Succeeded" : "Failed", String(run.status!.conditions[0].message)))
  if (!pipeline) return refuse(run, now, "CouldntGetPipeline", `Error retrieving pipeline for pipelinerun ${ns}/${run.metadata.name}: error when listing pipelines for pipelineRun ${run.metadata.name}: pipelines.tekton.dev "${name}" not found`), end("Warning")
  const wanted = [...pipeline.spec.tasks, ...(pipeline.spec.finally ?? [])] as { name: string; taskRef?: { name: string } }[]
  const taskOf = (t: { taskRef?: { name: string } }) => tektonOf(cluster, "Task", ns, t.taskRef?.name ?? "")
  const missing = wanted.find((t) => !taskOf(t))
  if (missing) return refuse(run, now, "CouldntGetTask", missingTask(run, name, missing.taskRef?.name ?? missing.name)), end("Warning")
  const given = (run.spec.params ?? []) as { name: string }[]
  const lacking = ((pipeline.spec.params ?? []) as { name: string; default?: unknown }[]).filter((p) => p.default === undefined && !given.some((g) => g.name === p.name)).map((p) => p.name)
  if (lacking.length) return refuse(run, now, "ParameterMissing", `PipelineRun ${ns}/${run.metadata.name} parameters is missing some parameters required by Pipeline ${name}'s parameters: pipelineRun missing parameters: [${lacking.join(" ")}]`), end("Warning")

  run.status = { startTime: now, ...run.status }
  if (told === "Cancelled" || told === "CancelledRunFinally") {
    for (const t of taskRunsOf(cluster, run)) if (!isOver(t) && t.metadata.labels?.["tekton.dev/memberOf"] !== "finally") stopTask(cluster, t, true)
  }
  const next = nextOf(run, pipeline, taskRunsOf(cluster, run))
  for (const t of next.start) runTask(cluster, run, undefined, { name: t.name, task: taskOf(t)!, member: next.finally ? "finally" : "tasks" })
  const taskRuns = taskRunsOf(cluster, run)
  if (next.over) setRun(run, next.over.status, next.over.reason, next.over.message, now)
  else running(run, now, taskRuns, pipeline)
  noteTasks(run, pipeline, taskRuns, next.over ? next.skipped : [])
  if (next.over) end(next.over.status === "True" ? "Normal" : "Warning")
  else bump(run)
}

/** What its controller counts: the runs of each pipeline that ended, and how long they took. */
function fakeTekton(cluster: string, q: RangeQuery): PromMatrix {
  const inNs = labelMatcher(q.query, "exported_namespace") ?? (() => true)
  const named = labelMatcher(q.query, "pipeline") ?? (() => true)
  const asked = labelMatcher(q.query, "status") ?? (() => true)
  const pipelines = all(cluster, "Pipeline").filter((o) => isTekton(o) && inNs(o.metadata.namespace ?? "") && named(o.metadata.name))
  const by = /sum by \((\w+)\)/.exec(q.query)?.[1]
  /** A pipeline's that ended in the step before `t` (five minutes at least, as a rate's window is): one every hour or two, one in five of them failing. */
  const EVERY = 5400
  const ran = (p: K8sObject, t: number, status: string) => {
    const from = Math.max(t - Math.max(q.step, 300), Date.parse(p.metadata.creationTimestamp!) / 1000)
    let n = 0
    for (let i = Math.floor(from / EVERY); i * EVERY <= t; i++) {
      const r = rng(`${cluster}/${p.metadata.namespace}/${p.metadata.name}/${i}`)
      const at = (i + r.next()) * EVERY
      if (at > from && at <= t && r.next() < 0.2 === (status === "failed")) n++
    }
    return n
  }
  const count = (status: string) => (t: number) => pipelines.reduce((n, p) => n + ran(p, t, status), 0)
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  if (!pipelines.length) return matrix([])
  const statuses = ["success", "failed"].filter(asked)
  if (!q.query.includes("_seconds_sum")) {
    if (by) return matrix(statuses.flatMap((status) => seriesOf(q, { status }, count(status))))
    return matrix(seriesOf(q, {}, (t) => statuses.reduce((n, s) => n + count(s)(t), 0)))
  }
  const took = (id: string, base: number) => (t: number) => base * (0.9 + rng(`${id}/${Math.floor(t / q.step)}`).next() * 0.2)
  if (by === "task") return matrix(pipelines.flatMap((p) => [...p.spec.tasks, ...(p.spec.finally ?? [])].flatMap((x: { taskRef: { name: string } }) => seriesOf(q, { task: x.taskRef.name }, took(`${p.metadata.uid}/${x.taskRef.name}`, ({ "git-clone": 9, "go-test": 74, lint: 38, "build-image": 96, notify: 4 } as Record<string, number>)[x.taskRef.name] ?? 60)))))
  // None in a step no run ended in.
  if (by === "pipeline") return matrix(pipelines.flatMap((p) => seriesOf(q, { pipeline: p.metadata.name }, (t) => (ran(p, t, "success") ? took(p.metadata.uid!, 185)(t) : undefined))))
  return matrix(statuses.flatMap((status) => seriesOf(q, { status }, (t) => (count(status)(t) ? took(`${cluster}/${status}`, status === "failed" ? 88 : 185)(t) : undefined))))
}

// ------------------------------------------------------------------ Argo Workflows

/** Its controller, for a workflow made, stopped, held or let go on; nothing for the rest of its kinds. */
function reconcileWorkflow(cluster: string, obj: K8sObject) {
  if (!isWorkflow(obj)) return
  if (!obj.status) {
    const ref = obj.spec.workflowTemplateRef
    if (ref) obj.metadata.labels = { ...obj.metadata.labels, [`workflows.argoproj.io/${ref.clusterScope ? "cluster-workflow-template" : "workflow-template"}`]: ref.name }
  }
  if (!isWorkflowOver(obj)) schedule(400, () => advanceWorkflow(cluster, obj))
}

/** Takes a workflow a step on. Each it starts ends well after a few seconds: nothing the demo starts is made to fail. */
function advanceWorkflow(cluster: string, obj: K8sObject) {
  const wf = liveOf(cluster, obj)
  if (!wf || isWorkflowOver(wf)) return
  const now = new Date().toISOString()
  const say = (type: "Normal" | "Warning", reason: string, message: string) => put(cluster, makeEvent(ctxFor(cluster), wf, type, reason, message, { ageMs: 0, source: "workflow-controller" }))
  const spec = specOf(wf, (kind, name) => all(cluster, kind, kind === "WorkflowTemplate" ? wf.metadata.namespace : undefined).find((o) => isArgoWorkflows(o) && o.metadata.name === name))
  if (!spec?.templates) {
    const ref = wf.spec.workflowTemplateRef
    const type = ref?.clusterScope ? "clusterworkflowtemplates" : "workflowtemplates"
    refuseWorkflow(wf, now, ref ? `${type}.argoproj.io "${ref.name}" not found` : "spec.templates is required")
    bump(wf)
    return say("Warning", "WorkflowFailed", String(wf.status!.message))
  }
  if (!wf.status?.phase) say("Normal", "WorkflowRunning", "Workflow Running")
  const podOf = (id: string) => ownedBy(cluster, "Pod", wf).find((p) => p.metadata.annotations?.["workflows.argoproj.io/node-id"] === id)
  const was = new Set(Object.values(wf.status?.nodes ?? {}).flatMap((n) => ((n as { phase: string }).phase === "Running" ? [(n as { id: string }).id] : [])))
  const started = advanceSteps(wf, spec, now)
  // Those it ended itself, told to stop: their pods end too.
  for (const id of was) {
    const pod = podOf(id)
    if (wf.status!.nodes[id].phase !== "Failed" || !pod) continue
    endStep(wf, wf.status!.nodes[id], pod, now, 143)
    bump(pod)
  }
  for (const node of started) {
    const pod = stepPod(ctxFor(cluster), wf, spec, node, 0)
    put(cluster, pod)
    schedule(stepTakes(node.templateName), () => {
      const live = liveOf(cluster, wf)
      const at = live?.status?.nodes?.[node.id]
      const p = liveOf(cluster, pod)
      if (!live || at?.phase !== "Running") return
      endStep(live, at, p, new Date().toISOString())
      if (p) bump(p)
      advanceWorkflow(cluster, live)
    })
  }
  bump(wf)
  if (isWorkflowOver(wf)) say(wf.status!.phase === "Succeeded" ? "Normal" : "Warning", `Workflow${wf.status!.phase}`, wf.status!.message ?? "Workflow completed")
}

/** What its controller counts: the workflows that ended, by how, and how long those of each template took. */
function fakeArgoWorkflows(cluster: string, q: RangeQuery): PromMatrix {
  const matcher = (label: string) => labelMatcher(q.query, label) ?? (() => true)
  const [inNs, named, asked] = [matcher("exported_namespace"), matcher("name"), matcher("phase")]
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  const scheduled = q.query.includes("cronworkflows_triggered")
  const templates = ["WorkflowTemplate", "ClusterWorkflowTemplate", "CronWorkflow"].filter((k) => (k === "CronWorkflow") === scheduled).flatMap((k) => all(cluster, k)).filter((o) => isArgoWorkflows(o) && (!o.metadata.namespace || inNs(o.metadata.namespace)) && named(o.metadata.name))
  if (!templates.length) return matrix([])
  const by = /sum by \((\w+)\)/.exec(q.query)?.[1]
  /** One a few hours, one in six of them failing. */
  const EVERY = 3 * 3600
  const ran = (o: K8sObject, t: number, phase?: string) => {
    const from = Math.max(t - Math.max(q.step, 300), Date.parse(o.metadata.creationTimestamp!) / 1000)
    let n = 0
    for (let i = Math.floor(from / EVERY); i * EVERY <= t; i++) {
      const r = rng(`${cluster}/${o.metadata.namespace}/${o.metadata.name}/${i}`)
      const at = (i + r.next()) * EVERY
      if (at > from && at <= t && (!phase || (r.next() < 1 / 6) === (phase === "Failed"))) n++
    }
    return n
  }
  const took = (o: K8sObject) => (t: number) => (ran(o, t) ? 190 * (0.9 + rng(`${o.metadata.uid}/${Math.floor(t / q.step)}`).next() * 0.2) : undefined)
  if (q.query.includes("runtime_sum")) return matrix(templates.flatMap((o) => seriesOf(q, by ? { name: o.metadata.name } : {}, took(o))))
  const phases = ["Succeeded", "Failed"].filter(asked)
  const count = (phase?: string) => (t: number) => templates.reduce((n, o) => n + ran(o, t, phase), 0)
  if (scheduled) return matrix(seriesOf(q, {}, count()))
  if (by) return matrix(phases.flatMap((phase) => seriesOf(q, { phase }, count(phase))))
  return matrix(seriesOf(q, {}, (t) => phases.reduce((n, p) => n + count(p)(t), 0)))
}

// ------------------------------------------------------------------ Crossplane

const xrdsOf = (cluster: string) => all(cluster, "CompositeResourceDefinition")
const isPausedObj = (o: K8sObject) => o.metadata.annotations?.[PAUSED] === "true"
const controllerOf = (cluster: string, o: K8sObject) => {
  const ref = o.metadata.ownerReferences?.find((x) => x.controller)
  return ref && all(cluster, ref.kind, o.metadata.namespace).find((x) => x.metadata.uid === ref.uid)
}
/** What an XR composed: resources it controls, in its namespace. */
const composedOf = (cluster: string, xr: K8sObject) =>
  all(cluster, undefined, xr.metadata.namespace).filter((o) => isManaged(o) && o.metadata.labels?.[COMPOSITE_LABEL] === xr.metadata.name && o.metadata.ownerReferences?.some((x) => x.uid === xr.metadata.uid))

function crossplaneEvent(cluster: string, obj: K8sObject, type: "Normal" | "Warning", reason: string, message: string) {
  put(cluster, makeEvent(ctxFor(cluster), obj, type, reason, message, { ageMs: 0, source: eventSource(obj) }))
}

/**
 * The XR controller: pick a Composition, run its pipeline, apply what it
 * renders (keeping each resource's name and the references it resolved),
 * delete what it no longer renders, and report readiness once they report it.
 */
function reconcileComposite(cluster: string, xr: K8sObject) {
  const now = new Date().toISOString()
  const prev = xr.status?.conditions
  if (isPausedObj(xr)) {
    xr.status = { ...xr.status, conditions: [since(prev, paused(now)), ...(prev ?? []).filter((c: { type: string }) => c.type !== "Synced")] }
    return
  }
  const xrd = xrdsOf(cluster).find((x) => x.spec.names.kind === xr.kind && x.spec.group === parseApiVersion(xr.apiVersion).group)
  const comp = selectComposition(xr, all(cluster, "Composition"), xrd)
  const fail = (message: string, reason: string) => {
    xr.status = { ...xr.status, conditions: [since(prev, syncError(message, now)), ...(prev ?? []).filter((c: { type: string }) => c.type !== "Synced")] }
    crossplaneEvent(cluster, xr, "Warning", reason, message)
  }
  if (!comp) return fail(`cannot select Composition: no Composition for ${xr.kind} matches ${JSON.stringify(xr.spec?.crossplane?.compositionSelector?.matchLabels ?? xr.spec?.crossplane?.compositionRef ?? {})}`, "SelectComposition")
  xr.spec = { ...xr.spec, crossplane: { ...xr.spec?.crossplane, compositionRef: { name: comp.metadata.name } } }
  const existing = composedOf(cluster, xr)
  let desired: K8sObject[]
  try {
    desired = compose(xr, comp, existing, getDb().r)
  } catch (e) {
    return fail((e as Error).message, "ComposeResources")
  }
  const applied: K8sObject[] = []
  const changed: K8sObject[] = []
  for (const d of desired) {
    const cur = existing.find((o) => o.metadata.name === d.metadata.name && o.kind === d.kind)
    if (!cur) {
      const r = getDb().r
      d.metadata = { ...d.metadata, uid: uid(r), resourceVersion: "1", generation: 1, creationTimestamp: now }
      put(cluster, d)
      applied.push(d)
      changed.push(d)
      continue
    }
    // References resolved before stay resolved, as they do in the live object.
    const refs = Object.fromEntries(Object.entries(cur.spec?.forProvider ?? {}).filter(([k]) => /(Ref)$/.test(k) || Object.keys(cur.spec.forProvider).includes(`${k}Selector`)))
    const spec = { ...d.spec, forProvider: { ...d.spec.forProvider, ...refs } }
    if (JSON.stringify(spec) !== JSON.stringify(cur.spec)) {
      cur.spec = spec
      cur.metadata.generation = (cur.metadata.generation ?? 1) + 1
      changed.push(cur)
    }
    cur.metadata.labels = d.metadata.labels
    cur.metadata.annotations = { ...cur.metadata.annotations, ...d.metadata.annotations }
    bump(cur)
    applied.push(cur)
  }
  for (const o of existing) if (!applied.includes(o)) cascadeDelete(cluster, o)
  xr.spec.crossplane.resourceRefs = applied.map(resourceRef)
  xr.status = compositeStatus(xr, comp, applied, now)
  if (changed.length) crossplaneEvent(cluster, xr, "Normal", "ComposeResources", "Successfully composed resources")
  for (const mr of changed) reconcileManaged(cluster, mr)
}

/** Recomputes an XR's status from what its resources report. */
function refreshComposite(cluster: string, xr: K8sObject) {
  const comp = all(cluster, "Composition").find((c) => c.metadata.name === xr.spec?.crossplane?.compositionRef?.name)
  if (!comp || isPausedObj(xr)) return
  xr.status = compositeStatus(xr, comp, composedOf(cluster, xr), new Date().toISOString())
  bump(xr)
}

/**
 * A provider, for one managed resource: resolve its references, then create it
 * in the cloud (or update it) asynchronously, as upjet does. A resource waiting
 * for a sibling is retried when that sibling becomes ready.
 */
function reconcileManaged(cluster: string, mr: K8sObject) {
  const now = new Date().toISOString()
  const prev = mr.status?.conditions
  const keep = (types: string[]) => (prev ?? []).filter((c: { type: string }) => types.includes(c.type))
  if (isPausedObj(mr)) {
    mr.status = { ...mr.status, conditions: [since(prev, paused(now)), ...keep(["Ready", "LastAsyncOperation", "AsyncOperation"])] }
    return
  }
  const xr = controllerOf(cluster, mr)
  const siblings = xr ? composedOf(cluster, xr) : []
  const unresolved = resolveReferences(mr, siblings)
  if (unresolved) {
    const message = `cannot resolve references: ${unresolved}`
    mr.status = { ...mr.status, conditions: [since(prev, syncError(message, now)), ...keep(["Ready"])] }
    crossplaneEvent(cluster, mr, "Warning", "CannotResolveResourceReferences", message)
    return
  }
  const exists = !!mr.status?.atProvider
  const failure = exists ? undefined : createFailure(mr, getDb().r)
  if (failure) {
    mr.status = { conditions: [since(prev, syncError(failure, now)), since(prev, creating(now)), ...asyncFailed(failure, now)] }
    crossplaneEvent(cluster, mr, "Warning", "CannotCreateExternalResource", failure)
    if (xr) refreshComposite(cluster, xr)
    return
  }
  mr.status = { ...mr.status, conditions: [since(prev, synced(now)), exists ? since(prev, available(now)) : since(prev, creating(now)), ...asyncOngoing(now)] }
  const generation = mr.metadata.generation
  schedule(exists ? 1500 : createMs(mr), () => {
    const live = liveOf(cluster, mr)
    // A newer change started its own call.
    if (!live || live.metadata.generation !== generation || isPausedObj(live)) return
    const at = new Date().toISOString()
    live.status = { atProvider: observe(live, getDb().r, live.status?.atProvider), conditions: [since(live.status?.conditions, synced(at)), since(live.status?.conditions, available(at)), ...asyncDone(at)] }
    bump(live)
    if (!exists) crossplaneEvent(cluster, live, "Normal", "CreatedExternalResource", "Successfully requested creation of external resource")
    const owner = controllerOf(cluster, live)
    if (!owner) return
    // Siblings that were waiting on this one's ID or ARN.
    for (const s of composedOf(cluster, owner)) {
      const waiting = s.status?.conditions?.some((c: { type: string; message?: string }) => c.type === "Synced" && c.message?.startsWith("cannot resolve references"))
      if (s !== live && waiting) reconcileManaged(cluster, s)
    }
    refreshComposite(cluster, owner)
  })
}

function reconcileCrossplane(cluster: string, obj: K8sObject): boolean {
  const now = new Date().toISOString()
  if (isComposite(obj, xrdsOf(cluster))) {
    reconcileComposite(cluster, obj)
    return true
  }
  if (isManaged(obj)) {
    reconcileManaged(cluster, obj)
    const xr = controllerOf(cluster, obj)
    if (xr) refreshComposite(cluster, xr)
    return true
  }
  switch (obj.kind) {
    case "CompositeResourceDefinition": {
      // Crossplane serves the XRD's composite resources with a CRD it owns.
      const existing = all(cluster, "CustomResourceDefinition").find((c) => c.metadata.name === obj.metadata.name)
      const next = xrdCrd(obj)
      next.metadata = { ...next.metadata, uid: existing?.metadata.uid ?? uid(getDb().r), resourceVersion: "1", creationTimestamp: existing?.metadata.creationTimestamp ?? now }
      put(cluster, next)
      obj.status = xrdStatus(obj, now)
      return true
    }
    case "Composition":
      // XRs on the Automatic update policy pick up a changed Composition.
      for (const xr of all(cluster).filter((o) => o.spec?.crossplane?.compositionRef?.name === obj.metadata.name && o.spec.crossplane.compositionUpdatePolicy !== "Manual" && isComposite(o, xrdsOf(cluster)))) {
        reconcileComposite(cluster, xr)
        bump(xr)
      }
      return true
  }
  if (isPackage(obj)) {
    obj.status = {
      currentIdentifier: obj.spec?.package,
      resolvedPackage: obj.spec?.package,
      conditions: [
        { type: "Installed", status: "True", reason: "ActivePackageRevision", lastTransitionTime: now },
        { type: "Healthy", status: "Unknown", reason: "UnknownPackageRevisionHealth", lastTransitionTime: now },
      ],
    }
    schedule(2500, () => {
      const live = liveOf(cluster, obj)
      if (!live) return
      live.status = { ...live.status, conditions: [live.status.conditions[0], { type: "Healthy", status: "True", reason: "HealthyPackageRevision", lastTransitionTime: new Date().toISOString() }] }
      bump(live)
    })
    return true
  }
  return false
}

// ------------------------------------------------------------------ Prometheus Operator and grafana-operator

/** Prometheus Operator: which servers select each configuration resource, and whether they accept it. */
function rebindMonitoring(cluster: string) {
  const now = new Date().toISOString()
  for (const o of bindMonitoring(all(cluster), () => now)) bump(o)
}

/** grafana-operator: applies folders, datasources, dashboards and alert rule groups to the instances they select. */
function resyncGrafana(cluster: string) {
  const now = new Date().toISOString()
  for (const o of syncGrafana(all(cluster), () => now)) bump(o)
}

/**
 * Prometheus Operator runs a Prometheus's or Alertmanager's StatefulSet:
 * creates it with the resource and scales it with `spec.replicas`, but leaves
 * it alone while the resource is paused.
 */
function reconcileMonitoringServer(cluster: string, cr: K8sObject) {
  if (cr.spec?.paused) return
  const want = Number(cr.spec?.replicas ?? 1)
  let sts = ownedBy(cluster, "StatefulSet", cr)[0]
  if (!sts) {
    const prometheus = cr.kind === "Prometheus"
    sts = makeWorkload(
      ctxFor(cluster),
      cr.metadata.namespace!,
      {
        name: `${cr.kind.toLowerCase()}-${cr.metadata.name}`,
        kind: "StatefulSet",
        image: cr.spec?.image ?? (prometheus ? "quay.io/prometheus/prometheus:v3.5.0" : "quay.io/prometheus/alertmanager:v0.28.1"),
        replicas: want,
        port: prometheus ? 9090 : 9093,
        storage: cr.spec?.storage?.volumeClaimTemplate?.spec?.resources?.requests?.storage,
        component: prometheus ? "prometheus" : "alert-router",
      },
      "platform",
      0,
    )
    sts.metadata.ownerReferences = [ownerRef(cr)]
    sts.metadata.labels = { ...sts.metadata.labels, "app.kubernetes.io/managed-by": "prometheus-operator" }
    put(cluster, sts)
  } else if (Number(sts.spec.replicas) !== want) {
    sts.spec.replicas = want
    sts.metadata.generation = (sts.metadata.generation ?? 1) + 1
    bump(sts)
  }
  reconcileStatefulSet(cluster, sts)
}

/** The two operators watch what they select and what it refers to, whatever changed in it. */
function notifyMonitoring(cluster: string, obj: K8sObject) {
  if (isMonitoringConfig(obj) || isMonitoringServer(obj) || obj.kind === "Secret" || obj.kind === "Namespace") rebindMonitoring(cluster)
  if (isGrafanaOperator(obj)) resyncGrafana(cluster)
}

/** What controllers write about in their logs (see `fakeLogs`). */
const isLogged = (o: K8sObject) => isFlux(o) || isOlm(o) || isStrimzi(o) || isLonghorn(o) || isVelero(o) || isArgo(o) || isKarpenter(o) || isSealedSecret(o) || isConstraint(o) || isArgoRollouts(o) || isPipelineRun(o) || isTaskRun(o) || isArgoWorkflows(o) || isCollector(o)

const veleroObjectsOf = (cluster: string, kind: string, ns?: string) => all(cluster, kind, ns).filter(isVelero)

/** How long until Velero lists again a backup whose object alone was deleted, from the storage it is still in. */
const VELERO_SYNC_MS = 30_000

const COPYING = ["New", "Accepted", "Prepared", "InProgress"]

/** Whether an object is what a node agent copies one volume by. */
const isVolumeCopy = (o: K8sObject) => ["PodVolumeBackup", "PodVolumeRestore", "DataUpload", "DataDownload"].includes(o.kind)

/** What the node agents copy for a backup or a restore, by its label on each. */
const volumeCopiesOf = (cluster: string, parent: K8sObject) =>
  all(cluster, undefined, parent.metadata.namespace).filter((o) => isVelero(o) && isVolumeCopy(o) && o.metadata.labels?.[`velero.io/${parent.kind.toLowerCase()}-name`] === parent.metadata.name)

/** Has the node agents copy volumes for a backup or a restore, by one object each, done after `ms` unless cancelled. */
function copyVolumes(cluster: string, parent: K8sObject, volumes: MountedVolume[], moved: boolean, ms: number) {
  const ctx = ctxFor(cluster)
  const steps = 4
  for (const v of volumes) {
    const made = volumeCopy(parent, v, moved, ctx.r.hash(5), { phase: "InProgress", startTimestamp: new Date().toISOString(), progress: { bytesDone: 0, totalBytes: v.bytes } })
    const copy = { ...made, metadata: meta(ctx, made.metadata.name!, made.metadata.namespace, 0, { labels: made.metadata.labels, annotations: made.metadata.annotations, ownerReferences: made.metadata.ownerReferences }) } as K8sObject
    put(cluster, copy)
    for (let i = 1; i <= steps; i++) {
      schedule((ms * i) / steps, () => {
        const live = liveOf(cluster, copy)
        if (live?.status?.phase !== "InProgress") return
        live.status = { ...live.status, progress: { bytesDone: Math.round((v.bytes * i) / steps), totalBytes: v.bytes }, ...(i === steps ? { phase: "Completed", completionTimestamp: new Date().toISOString() } : {}) }
        bump(live)
      })
    }
    const location = String(parent.spec.storageLocation ?? "default")
    if (parent.kind === "Backup" && !veleroObjectsOf(cluster, "BackupRepository", parent.metadata.namespace).some((r) => r.spec.volumeNamespace === v.namespace && r.spec.backupStorageLocation === location)) {
      put(cluster, {
        apiVersion: "velero.io/v1", kind: "BackupRepository",
        metadata: meta(ctx, repositoryName(v.namespace, location), parent.metadata.namespace, 0, { labels: { "velero.io/repository-type": "kopia", "velero.io/storage-location": location, "velero.io/volume-namespace": v.namespace } }),
        spec: repositorySpec(v.namespace, location),
        status: { phase: "Ready", lastMaintenanceTime: new Date().toISOString() },
      })
    }
  }
}

/** What a restore copies back: the volumes its backup holds of the namespaces it brings back under another name. Those still where they were are left as they are. */
function restoredVolumes(restore: K8sObject, copies: K8sObject[]): MountedVolume[] {
  const mapping: Record<string, string> = restore.spec.namespaceMapping ?? {}
  return copies.flatMap((c) => {
    const from = String(c.spec.pod?.namespace ?? c.spec.sourceNamespace)
    if (c.status?.phase !== "Completed" || !mapping[from] || !takesNamespace(restore.spec, from)) return []
    const pvc = c.spec.sourcePVC ?? c.metadata.annotations?.["velero.io/pvc-name"]
    return [{ namespace: mapping[from], pod: String(c.spec.pod?.name), node: String(c.status.node), volume: String(c.spec.volume), pvc, bytes: c.status.progress.totalBytes }]
  })
}

/** Runs a Backup or a Restore as Velero's server does: refused at once, or done a few seconds later. */
function runVelero(cluster: string, obj: K8sObject) {
  const ns = obj.metadata.namespace
  const refuse = (validationErrors: string[]) => {
    obj.status = { phase: "FailedValidation", validationErrors }
    bump(obj)
  }
  if (obj.kind === "Backup") {
    const locations = veleroObjectsOf(cluster, "BackupStorageLocation", ns)
    const wanted = obj.spec?.storageLocation ?? locations.find((l) => l.spec.default)?.metadata.name ?? "default"
    const location = locations.find((l) => l.metadata.name === wanted)
    const snapshots = veleroObjectsOf(cluster, "VolumeSnapshotLocation", ns).map((l) => l.metadata.name)
    obj.spec = { ...backupSpec(obj.spec, wanted), ...(snapshots.length ? { volumeSnapshotLocations: obj.spec?.volumeSnapshotLocations ?? snapshots } : {}) }
    obj.metadata.labels = { ...obj.metadata.labels, "velero.io/storage-location": wanted }
    if (location?.status?.phase !== "Available") return refuse(unavailable(wanted, !!location))
  } else {
    obj.spec = { itemOperationTimeout: "4h0m0s", hooks: {}, ...obj.spec }
    if (obj.spec.scheduleName && !obj.spec.backupName) {
      const last = veleroObjectsOf(cluster, "Backup", ns)
        .filter((b) => b.metadata.labels?.["velero.io/schedule-name"] === obj.spec.scheduleName && b.status?.phase === "Completed")
        .sort((a, b) => String(b.status!.startTimestamp).localeCompare(String(a.status!.startTimestamp)))[0]
      if (!last) return refuse(["No completed backups found for schedule"])
      obj.spec.backupName = last.metadata.name
    }
    if (!veleroObjectsOf(cluster, "Backup", ns).some((b) => b.metadata.name === obj.spec.backupName)) {
      return refuse([`Error retrieving backup: can't find backup ${ns}/${obj.spec.backupName}: Backup.velero.io "${obj.spec.backupName}" not found`])
    }
  }
  const items = all(cluster).filter((o) => takesNamespace(obj.spec, o.metadata.namespace ?? "")).length
  const backup = obj.kind === "Restore" ? veleroObjectsOf(cluster, "Backup", ns).find((b) => b.metadata.name === obj.spec.backupName) : undefined
  const held = backup ? volumeCopiesOf(cluster, backup) : []
  const moved = backup ? held.some((c) => c.kind === "DataUpload") : !!obj.spec.snapshotMoveData
  const volumes = backup ? restoredVolumes(obj, held) : moved || obj.spec.defaultVolumesToFsBackup ? mountedVolumes(all(cluster), obj.spec) : []
  // Volumes take the longest: long enough to see one copied, and to cancel it.
  const takes = volumes.length ? 14_000 : 5000
  if (volumes.length) copyVolumes(cluster, obj, volumes, moved, takes - 2000)
  const started = Date.now()
  const done = obj.kind === "Backup" ? "itemsBackedUp" : "itemsRestored"
  obj.status = { phase: "InProgress", startTimestamp: new Date(started).toISOString(), progress: { totalItems: items, [done]: 0 } }
  bump(obj)
  schedule(2000, () => {
    const live = liveOf(cluster, obj)
    if (!live) return
    live.status = { ...live.status, progress: { totalItems: items, [done]: Math.floor(items / 2) } }
    bump(live)
  })
  schedule(takes, () => {
    const live = liveOf(cluster, obj)
    if (!live) return
    const errors = volumeCopiesOf(cluster, live).filter((c) => c.status?.phase !== "Completed").length
    // What a restore finds there already is left as it is, which it warns of.
    live.status = finished(live.kind, started, Date.now() - started, items, { ttl: live.spec.ttl, errors, warnings: live.kind === "Restore" && !live.spec.namespaceMapping ? 1 : 0 })
    bump(live)
  })
}

/** Deletes a backup with its data and the record of its restores, and then the request; one that can't be stays, saying why. */
function deleteVeleroBackup(cluster: string, request: K8sObject) {
  const ns = request.metadata.namespace
  const name = request.spec?.backupName
  const backup = veleroObjectsOf(cluster, "Backup", ns).find((b) => b.metadata.name === name)
  const location = veleroObjectsOf(cluster, "BackupStorageLocation", ns).find((l) => l.metadata.name === backup?.spec.storageLocation)
  const error = !backup ? "backup not found" : !location ? `backup storage location ${backup.spec.storageLocation} not found` : location.status?.phase !== "Available" ? `cannot delete backup because backup storage location ${location.metadata.name} is currently in ${location.status?.phase} state` : undefined
  if (error) {
    request.status = { phase: "Processed", errors: [error] }
    return bump(request)
  }
  request.status = { phase: "InProgress" }
  backup!.status = { ...backup!.status, phase: "Deleting" }
  bump(request)
  bump(backup!)
  schedule(3000, () => {
    for (const r of veleroObjectsOf(cluster, "Restore", ns)) if (r.spec.backupName === name) drop(cluster, r)
    for (const c of volumeCopiesOf(cluster, backup!)) drop(cluster, c)
    if (liveOf(cluster, backup!)) drop(cluster, backup!)
    if (liveOf(cluster, request)) drop(cluster, request)
  })
}

/** How long a link into the storage is good for; the request for it goes with it. */
const VELERO_LINK_MS = 10 * 60_000

/** Answers a request for a file of a backup's or a restore's with a link to it; one of what isn't there, or whose storage can't be reached, gets none. */
function answerDownload(cluster: string, request: K8sObject) {
  const ns = request.metadata.namespace
  const { kind = "", name } = request.spec?.target ?? {}
  const restore = kind.startsWith("Restore") ? veleroObjectsOf(cluster, "Restore", ns).find((r) => r.metadata.name === name) : undefined
  const backup = veleroObjectsOf(cluster, "Backup", ns).find((b) => b.metadata.name === (restore ? restore.spec.backupName : name))
  const location = veleroObjectsOf(cluster, "BackupStorageLocation", ns).find((l) => l.metadata.name === backup?.spec.storageLocation)
  const { bucket, prefix } = location?.spec.objectStorage ?? {}
  const file = `${restore ? `restores/${name}/restore-${name}` : `backups/${name}/${name}`}-${kind.endsWith("Log") ? "logs" : "results"}.gz`
  request.status = {
    expiration: new Date(Date.now() + VELERO_LINK_MS).toISOString(),
    ...(location?.status?.phase === "Available" ? { phase: "Processed", downloadURL: `https://storage.example.com/${[bucket, prefix, file].filter(Boolean).join("/")}?X-Expires=600` } : {}),
  }
  bump(request)
  schedule(VELERO_LINK_MS, () => liveOf(cluster, request) && drop(cluster, request))
}

function reconcileVelero(cluster: string, obj: K8sObject) {
  if (isVolumeCopy(obj)) {
    if (!obj.spec?.cancel || !COPYING.includes(obj.status?.phase)) return
    obj.status = { ...obj.status, phase: "Canceling" }
    bump(obj)
    return schedule(1500, () => {
      const live = liveOf(cluster, obj)
      if (!live) return
      live.status = { ...live.status, phase: "Canceled", completionTimestamp: new Date().toISOString() }
      bump(live)
    })
  }
  if (obj.kind === "Schedule") {
    const invalid = invalidSchedule(obj.spec?.schedule)
    const { lastBackup } = obj.status ?? {}
    obj.status = { ...(lastBackup ? { lastBackup } : {}), ...(invalid ? { phase: "FailedValidation", validationErrors: [invalid] } : { phase: "Enabled" }) }
    bump(obj)
  } else if (obj.kind === "BackupStorageLocation" && !obj.status) {
    obj.status = { phase: "Available", lastValidationTime: new Date().toISOString(), lastSyncedTime: new Date().toISOString() }
    bump(obj)
  }
}

/** The server picks up what is made a moment later: until then it has no status. */
function onCreateVelero(cluster: string, obj: K8sObject) {
  delete obj.status
  schedule(1000, () => {
    const live = liveOf(cluster, obj)
    if (!live) return
    if (live.kind === "Backup" || live.kind === "Restore") return runVelero(cluster, live)
    if (live.kind === "DeleteBackupRequest") return deleteVeleroBackup(cluster, live)
    if (live.kind === "DownloadRequest") return answerDownload(cluster, live)
    reconcileVelero(cluster, live)
  })
}

function reconcile(cluster: string, obj: K8sObject) {
  noteMetallb(cluster, obj)
  if (isMetallb(obj)) return
  if (isStrimzi(obj)) return reconcileStrimzi(cluster, obj)
  if (isLonghorn(obj)) return reconcileLonghorn(cluster, obj)
  if (isClusterApi(obj)) return syncClusterApi(cluster)
  if (reconcileOpenShift(cluster, obj)) return
  if (isOlm(obj)) return reconcileOlm(cluster, obj)
  noteKnative(cluster, obj)
  if (isKnativeService(obj)) return reconcileKnativeService(cluster, obj)
  if (isKnative(obj)) return
  if (isVelero(obj)) return reconcileVelero(cluster, obj)
  if (isEso(obj)) return reconcileEso(cluster, obj)
  if (reconcileCrossplane(cluster, obj)) return
  if (reconcileKeda(cluster, obj)) return
  if (isSealedSecret(obj)) return unseal(cluster, obj)
  if (isKarpenter(obj)) return reconcileKarpenter(cluster, obj)
  if (isProviderClass(obj)) return retryMounts(cluster, obj)
  if (obj.kind === "Deployment" || obj.kind === "StatefulSet" || obj.kind === "Secret") retryKeda(cluster)
  if (isConstraint(obj) || isConstraintTemplate(obj)) return reconcileGatekeeper(cluster, obj)
  if (isTekton(obj)) return reconcileTekton(cluster, obj)
  if (isArgoWorkflows(obj)) return reconcileWorkflow(cluster, obj)
  if (isRollout(obj)) reconcileRollout(cluster, obj)
  else if (isAnalysisRun(obj) || isExperiment(obj)) return terminateAnalysis(cluster, obj)
  if (constraintsOf(cluster).length) auditGatekeeper(cluster)
  if (isKyvernoPolicy(obj) || isPolicyException(obj)) return reconcileKyverno(cluster, obj)
  if (isMonitoringServer(obj)) return reconcileMonitoringServer(cluster, obj)
  if (isOtel(obj)) return reconcileOtel(cluster, obj)
  scanKyvernoLater(cluster, obj)
  if (obj.kind === "CronJob" || obj.apiVersion === "apps/v1") scanTrivyLater(cluster)
  if (obj.kind === "Cluster" && isCnpg(obj)) return reconcileCnpgCluster(cluster, obj)
  if (isPgo(obj)) {
    if (obj.kind === "PostgresCluster") return reconcilePostgresCluster(cluster, obj)
    if (obj.kind === "PGUpgrade") return reconcilePgUpgrade(cluster, obj)
    return
  }
  switch (obj.kind) {
    case "Deployment":
      return reconcileDeployment(cluster, obj)
    case "StatefulSet":
      return reconcileStatefulSet(cluster, obj)
    case "Application":
      return reconcileApplication(obj)
  }
  if (isFlux(obj)) reconcileFlux(cluster, obj)
}

function onCreate(cluster: string, obj: K8sObject) {
  if (isCnpg(obj)) return onCreateCnpg(cluster, obj)
  if (isTekton(obj)) return reconcileTekton(cluster, obj)
  if (isArgoWorkflows(obj)) return reconcileWorkflow(cluster, obj)
  if (isPgo(obj)) return onCreatePgo(cluster, obj)
  if (isOlmSubscription(obj)) return onCreateSubscription(cluster, obj)
  if (isVelero(obj)) return onCreateVelero(cluster, obj)
  if (cluster === HUB_CLUSTER && isIdpCluster(obj)) {
    return schedule(1500, () => {
      obj.status = probeStatus(obj.metadata.name)
      bump(obj)
    })
  }
  const ctx = ctxFor(cluster)
  switch (obj.kind) {
    case "Namespace":
      obj.status = { phase: "Active" }
      scanKyvernoLater(cluster, obj)
      return
    case "Pod":
      obj.spec.nodeName ??= ctx.r.pick(ctx.nodes)
      setPodState(ctx.r, obj, "ContainerCreating")
      schedule(2500, () => mountSecrets(cluster, obj) && setPodState(ctx.r, obj, "Running"))
      return
    case "PersistentVolumeClaim":
      obj.status = { phase: "Pending" }
      schedule(2500, () => {
        obj.status = { phase: "Bound", accessModes: obj.spec.accessModes, capacity: { storage: obj.spec.resources?.requests?.storage } }
        obj.spec.volumeName = `pvc-${uid(ctx.r)}`
        if (obj.spec.storageClassName !== LONGHORN_CLASS) return
        const pv = makePvc(ctx, obj.metadata.namespace!, obj.metadata.name, obj.spec.resources?.requests?.storage, {}, 0, true).pv!
        pv.metadata.name = obj.spec.volumeName
        put(cluster, pv)
        provisionLonghorn(cluster, obj, pv)
      })
      return
    case "Application":
      obj.status = { sync: { status: "OutOfSync" }, health: { status: "Missing" } }
      // One that doesn't sync automatically waits for someone to sync it.
      if (!obj.spec?.syncPolicy?.automated) return
      schedule(3000, () => {
        obj.status = { sync: { status: "Synced", revision: ctx.r.hash(40) }, health: { status: "Healthy" }, operationState: { phase: "Succeeded", message: "successfully synced (all tasks run)", finishedAt: new Date().toISOString() }, reconciledAt: new Date().toISOString() }
      })
      return
    case "Job":
      if (obj.apiVersion === "batch/v1") return runJob(cluster, obj)
      break
    case "Service":
      // Knative's has the same name.
      if (obj.apiVersion !== "v1") break
      obj.spec.clusterIP ??=`10.96.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`
      obj.spec.type ??= "ClusterIP"
      noteKnative(cluster, obj)
      return noteMetallb(cluster, obj)
  }
  reconcile(cluster, obj)
}

function cascadeDelete(cluster: string, obj: K8sObject) {
  const composite = isManaged(obj) ? controllerOf(cluster, obj) : undefined
  drop(cluster, obj)
  // A composed resource deleted on its own is composed again (under a new name).
  if (composite) schedule(1000, () => liveOf(cluster, composite) && (reconcileComposite(cluster, composite), bump(composite)))
  // Reports go with their resources (they're owned); a policy or exception that goes changes everyone's.
  if (isKyvernoPolicy(obj) || isPolicyException(obj)) rescanKyverno(cluster)
  notifyMonitoring(cluster, obj)
  noteMetallb(cluster, obj)
  if (isStrimzi(obj)) for (const o of touchedBy(obj, all(cluster))) reconcileStrimzi(cluster, o)
  if (isLonghorn(obj)) syncLonghorn(cluster)
  if (isClusterApi(obj)) syncClusterApi(cluster)
  noteKnative(cluster, obj)
  // A backup is what is in the storage: its object alone deleted, Velero makes it again.
  if (isVelero(obj) && obj.kind === "Backup" && obj.status?.completionTimestamp) {
    schedule(VELERO_SYNC_MS, () => put(cluster, { ...obj, metadata: { ...obj.metadata, uid: uid(getDb().r), creationTimestamp: new Date().toISOString() } }))
  }
  if (isKeda(obj)) refreshTriggerAuths(cluster)
  if (isNodeClaim(obj)) drainNodeOf(cluster, obj)
  if (isMachine(obj)) {
    drainNode(cluster, obj.status?.nodeRef?.name)
    // The set it was of makes another in its place.
    const set = all(cluster, "MachineSet").find((s) => isMachineSet(s) && obj.metadata.ownerReferences?.some((r) => r.uid === s.metadata.uid))
    if (set) reconcileMachineSet(cluster, set)
  }
  // The copies in other namespaces go with it.
  if (isCsv(obj) && !isCopiedCsv(obj)) for (const o of all(cluster, obj.kind)) if (o.metadata.name === obj.metadata.name && o.metadata.labels?.["olm.copiedFrom"] === obj.metadata.namespace) drop(cluster, o)
  if (isMachine(obj) || isOpenShiftRoute(obj)) schedule(600, () => refreshOpenShift(cluster))
  // Its constraints go with their kind, which Gatekeeper takes away with the template.
  if (isConstraintTemplate(obj)) for (const o of constraintsOf(cluster)) if (o.kind.toLowerCase() === obj.metadata.name) drop(cluster, o)
  const dependents = all(cluster).filter((o) => o.metadata.ownerReferences?.some((r) => r.uid === obj.metadata.uid))
  for (const d of dependents) cascadeDelete(cluster, d)
  if (isKarpenter(obj)) refreshNodePools(cluster)
  if (obj.kind === "Namespace") for (const o of all(cluster, undefined, obj.metadata.name)) drop(cluster, o)
  if (obj.kind === "Pod") {
    const owner = obj.metadata.ownerReferences?.[0]
    if (owner?.kind === "ReplicaSet") {
      const rs = all(cluster, "ReplicaSet", obj.metadata.namespace).find((r) => r.metadata.uid === owner.uid)
      const deploy = rs && all(cluster, "Deployment", obj.metadata.namespace).find((d) => d.metadata.uid === rs.metadata.ownerReferences?.[0]?.uid)
      if (deploy) reconcileDeployment(cluster, deploy)
      const rollout = rs && all(cluster, "Rollout", obj.metadata.namespace).find((o) => o.metadata.uid === rs.metadata.ownerReferences?.[0]?.uid)
      if (rs && rollout) scaleReplicaSet(cluster, rs, rs.spec.replicas)
    } else if (owner?.kind === "StatefulSet") {
      const sts = all(cluster, "StatefulSet", obj.metadata.namespace).find((s) => s.metadata.uid === owner.uid)
      if (sts) reconcileStatefulSet(cluster, sts)
    } else if (owner?.kind === "Cluster") {
      // CloudNativePG recreates a lost instance under the same name.
      const pg = all(cluster, "Cluster", obj.metadata.namespace).find((c) => c.metadata.uid === owner.uid)
      if (pg) reconcileCnpgCluster(cluster, pg)
    }
  }
}

function bump(obj: K8sObject) {
  obj.metadata.resourceVersion = String(Number(obj.metadata.resourceVersion ?? 0) + 1)
}

// ------------------------------------------------------------------ helpers

const DNS1123 = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/

function validate(t: ResourceType, obj: K8sObject) {
  const name = obj.metadata?.name
  if (!name) throw new ApiError(422, "Invalid", `${t.kind} is invalid: metadata.name: Required value: name is required`)
  if (!DNS1123.test(name) || name.length > 253) {
    throw new ApiError(422, "Invalid", `${t.kind} "${name}" is invalid: metadata.name: Invalid value: "${name}": a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, '-' or '.', and must start and end with an alphanumeric character`)
  }
  if (["Deployment", "StatefulSet"].includes(obj.kind)) {
    const replicas = obj.spec?.replicas
    if (replicas !== undefined && (!Number.isInteger(replicas) || replicas < 0)) {
      throw new ApiError(422, "Invalid", `${t.kind} "${name}" is invalid: spec.replicas: Invalid value: ${JSON.stringify(replicas)}: must be greater than or equal to 0`)
    }
    if (!obj.spec?.template?.spec?.containers?.length) {
      throw new ApiError(422, "Invalid", `${t.kind} "${name}" is invalid: spec.template.spec.containers: Required value`)
    }
  }
  if (isCnpg(obj)) validateCnpg(obj)
  if (t.group === IDP_GROUP && obj.kind === "Theme") {
    const errs = validateTheme(obj.spec)
    if (errs.length) throw new ApiError(422, "Invalid", `Theme "${name}" is invalid: ${errs.join(", ")}`)
  }
  if (t.group === IDP_GROUP && obj.kind === "Profile") {
    const errs = validateProfile(obj.spec)
    if (errs.length) throw new ApiError(422, "Invalid", `Profile "${name}" is invalid: ${errs.join(", ")}`)
  }
}

/** What CloudNativePG's admission webhook and CRD schema reject. */
function validateCnpg(obj: K8sObject) {
  const name = obj.metadata.name
  const invalid = (field: string, msg: string) => {
    throw new ApiError(422, "Invalid", `${obj.kind}.postgresql.cnpg.io "${name}" is invalid: ${field}: ${msg}`)
  }
  switch (obj.kind) {
    case "Cluster": {
      const n = obj.spec?.instances
      if (!Number.isInteger(n) || n < 1) invalid("spec.instances", `Invalid value: ${JSON.stringify(n)}: spec.instances in body should be greater than or equal to 1`)
      if (!obj.spec?.storage?.size) invalid("spec.storage.size", "Required value: Size not configured. Please add it, or a storage class")
      if (!/^\d+(Mi|Gi|Ti)$/.test(obj.spec.storage.size)) invalid("spec.storage.size", `Invalid value: "${obj.spec.storage.size}": quantities must match the regular expression '^([+-]?[0-9.]+)([eEinumkKMGTP]*[-+]?[0-9]*)$'`)
      if (name.length > 50) invalid("metadata.name", `Invalid value: "${name}": the maximum length of a cluster name is 50 characters`)
      const roles: string[] = (obj.spec.managed?.roles ?? []).map((r: { name: string }) => r.name)
      const dup = roles.find((r, i) => roles.indexOf(r) !== i)
      if (dup) invalid("spec.managed.roles", `Duplicate value: "${dup}": role names must be unique`)
      const reserved = roles.find((r) => ["postgres", "streaming_replica"].includes(r))
      if (reserved) invalid("spec.managed.roles", `Invalid value: "${reserved}": this role is reserved for the operator`)
      return
    }
    case "Backup":
    case "ScheduledBackup":
    case "Pooler":
    case "Database":
      if (!obj.spec?.cluster?.name) invalid("spec.cluster.name", "Required value")
      if (obj.kind === "Database" && !obj.spec?.name) invalid("spec.name", "Required value")
      if (obj.kind === "Database" && !obj.spec?.owner) invalid("spec.owner", "Required value")
      if (obj.kind === "ScheduledBackup" && (obj.spec?.schedule ?? "").trim().split(/\s+/).length !== 6) {
        invalid("spec.schedule", `Invalid value: "${obj.spec?.schedule}": the schedule has six fields, seconds first (e.g. "0 0 2 * * *")`)
      }
      return
  }
}

function mergePatch(target: unknown, patch: unknown): unknown {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return patch
  const out: Record<string, unknown> = target && typeof target === "object" && !Array.isArray(target) ? { ...(target as Record<string, unknown>) } : {}
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k]
    else out[k] = mergePatch(out[k], v)
  }
  return out
}

/**
 * Server-side apply, roughly: maps merge like a merge patch, and lists of
 * objects keyed by `name` (containers, ports, env) merge item by item, the way
 * Kubernetes' list-map merge keys do. Other lists are replaced.
 */
function applyMerge(target: unknown, applied: unknown): unknown {
  if (Array.isArray(applied) && Array.isArray(target) && applied.every((x) => x && typeof x === "object" && "name" in x)) {
    return applied.map((item) => applyMerge(target.find((t) => t && typeof t === "object" && t.name === item.name), item))
  }
  if (applied === null || typeof applied !== "object" || Array.isArray(applied)) return applied
  const out: Record<string, unknown> = target && typeof target === "object" && !Array.isArray(target) ? { ...(target as Record<string, unknown>) } : {}
  for (const [k, v] of Object.entries(applied)) out[k] = applyMerge(out[k], v)
  return out
}

const INTERNAL = "fake.kubernetic.com/"

/**
 * Clones an object for the client, hiding the fake backend's bookkeeping
 * annotations, and tags the IDP's built-ins as the backend does.
 */
function tagged<T extends K8sObject>(cluster: string, obj: T): ClusterObject<T> {
  const out: ClusterObject<T> = { ...structuredClone(obj), $cluster: cluster }
  const a = out.metadata.annotations
  if (a) for (const k of Object.keys(a)) if (k.startsWith(INTERNAL)) delete a[k]
  const t = cluster === HUB_CLUSTER && parseApiVersion(obj.apiVersion).group === IDP_GROUP ? typeOfKind(cluster, obj.apiVersion, obj.kind) : undefined
  if (t && builtInOf(cluster, t, obj.metadata.name)) out.$builtIn = isOriginal(cluster, t, obj.metadata.name) ? "original" : "customized"
  // What the cluster status controller records: the types each cluster serves beyond Kubernetes' core groups.
  if (t?.resource === "clusters" && out.status && getDb().stores.has(obj.metadata.name)) {
    out.status.resourceTypes = typesFor(obj.metadata.name)
      .filter((x) => x.group.includes("."))
      .map((x) => `${x.resource}.${x.group}`)
      .sort()
  }
  return out
}

/** Carries bookkeeping annotations over from the stored object, since clients never see them. */
function keepInternal(current: K8sObject, next: K8sObject) {
  for (const [k, v] of Object.entries(current.metadata.annotations ?? {})) {
    if (k.startsWith(INTERNAL)) next.metadata.annotations = { ...next.metadata.annotations, [k]: v }
  }
}

function stripClientFields(obj: K8sObject): K8sObject {
  const { $cluster: _drop, $builtIn: _b, $cells: _c, $printedAt: _p, ...rest } = obj as ClusterObject
  void _drop
  void _b
  void _c
  void _p
  return structuredClone(rest)
}

async function respond<T>(fn: () => T): Promise<T> {
  if (config.latency === Infinity) return new Promise<T>(() => {})
  await new Promise((r) => setTimeout(r, config.latency * (0.6 + Math.random() * 0.8)))
  if (config.fail) throw new ApiError(config.fail.status, "InternalError", config.fail.message)
  tick()
  return fn()
}

const isIdpCluster = (o: K8sObject) => o.kind === "Cluster" && parseApiVersion(o.apiVersion).group === IDP_GROUP

/** The hub, registered or not, and every cluster a `Cluster` registers. */
function registeredClusters(): string[] {
  const names = all(HUB_CLUSTER, "Cluster").filter(isIdpCluster).map((c) => c.metadata.name)
  return [HUB_CLUSTER, ...names.filter((n) => n !== HUB_CLUSTER)]
}

/**
 * The cluster status controller's probe, as it would find `cluster`: a
 * cluster the fake holds answers with its nodes and pods, any other one not.
 */
function probeStatus(cluster: string): Record<string, unknown> {
  const seed = FLEET.find((c) => c.name === cluster)
  if (!getDb().stores.has(cluster) || getDb().unreachable.has(cluster)) {
    return { phase: "Unreachable", message: `Get "${seed?.spec.server ?? cluster}/version": dial tcp: i/o timeout` }
  }
  const nodes = all(cluster, "Node")
  const notReady = nodes.filter((n) => !n.status.conditions.some((x: { type: string; status: string }) => x.type === "Ready" && x.status === "True")).length
  return {
    phase: notReady ? "Degraded" : "Ready",
    kubernetesVersion: seed?.version,
    nodeCount: nodes.length,
    podCount: all(cluster, "Pod").length,
    lastHeartbeat: new Date().toISOString(),
    ...(notReady ? { message: `${notReady} of ${nodes.length} nodes are NotReady` } : {}),
  }
}

// ------------------------------------------------------------------ metrics
//
// metrics-server keeps no objects: it answers from what the kubelets last
// reported. The fake derives each running container's usage from its
// requests, drifting minute by minute, and a node's from its pods' plus the
// system's own share. Like the real API it can be listed and read, not watched.

const METRICS_WINDOW_MS = 20_000

/** 0 ≤ x < 1, the same for the same key. */
function noise(key: string): number {
  return rng(key).next()
}

const cpuText = (cores: number) => `${Math.round(cores * 1e9)}n`
const memoryText = (bytes: number) => `${Math.round(bytes / 1024)}Ki`

function metricsMeta(name: string, namespace: string | undefined, labels: Record<string, string> | undefined) {
  return {
    metadata: { name, ...(namespace ? { namespace } : {}), labels, creationTimestamp: new Date().toISOString() },
    timestamp: new Date(Date.now() - METRICS_WINDOW_MS / 2).toISOString(),
    window: `${METRICS_WINDOW_MS / 1000}s`,
  }
}

/**
 * The kubelet's stats of a bound claim's volume: used bytes filling slowly
 * from where the claim started, and the share of inodes in use. Unbound
 * claims report nothing, as no kubelet mounts them.
 */
function fakeVolumeStats(cluster: string, ns: string, claim: string, field: "volumeUsed" | "inodes", q: RangeQuery): PromMatrix {
  const pvc = all(cluster, "PersistentVolumeClaim", ns).find((c) => c.metadata.name === claim)
  if (!pvc || pvc.status?.phase !== "Bound") return { resultType: "matrix", result: [] }
  const capacity = parseQuantity(pvc.status?.capacity?.storage ?? pvc.spec?.resources?.requests?.storage) ?? 10 * 2 ** 30
  const key = `${cluster}/${ns}/${claim}`
  const created = Date.parse(pvc.metadata.creationTimestamp ?? "") / 1000
  const base = 0.2 + 0.45 * noise(`${key}/fill`)
  const values: [number, string][] = []
  for (let t = q.start; t <= q.end; t += q.step) {
    if (t < created) continue
    const days = (t - created) / 86400
    const fill = Math.min(0.97, base + 0.01 * days + 0.02 * noise(`${key}/${Math.floor(t / 3600)}`))
    values.push([t, String(field === "volumeUsed" ? fill * capacity : fill * (0.3 + 0.4 * noise(`${key}/inodes`)))])
  }
  return { resultType: "matrix", result: values.length ? [{ metric: {}, values }] : [] }
}

/**
 * What a query's matcher on `label` takes (`="v"`, `!="v"`, `=~"re"`,
 * `!~"re"`, regexes anchored as PromQL anchors them), or undefined when it
 * has none.
 */
function labelMatcher(query: string, label: string): ((v: string) => boolean) | undefined {
  const m = new RegExp(`\\b${label}\\s*(=~|!~|!=|=)\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(query)
  if (!m) return undefined
  const value = m[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\")
  const re = m[1].endsWith("~") ? new RegExp(`^(?:${value})$`) : undefined
  return (v) => (re ? re.test(v) : v === value) !== m[1].startsWith("!")
}

/** A single series, summed: `count` at each step. */
function countSeries(q: RangeQuery, count: (t: number) => number): PromMatrix {
  const values: [number, string][] = []
  for (let t = q.start; t <= q.end; t += q.step) values.push([t, String(count(t))])
  return { resultType: "matrix", result: [{ metric: {}, values }] }
}

/**
 * kube-state-metrics' `kube_node_status_condition` for the `Ready`
 * condition, summed: how many nodes had a status the query's `status`
 * matcher takes ("true" unless it says otherwise) at each step. A node has
 * had its condition's status since its `lastTransitionTime`, and the other
 * one before, back to its creation.
 */
function fakeNodeCondition(cluster: string, q: RangeQuery): PromMatrix {
  const takes = labelMatcher(q.query, "status") ?? ((s) => s === "true")
  const nodes = all(cluster, "Node").map(nodeReadiness)
  return countSeries(q, (t) => nodes.filter((n) => n(t) !== undefined && takes(n(t)!)).length)
}

/**
 * An object's `type` condition's status ("True", "False", "Unknown") at a
 * time (seconds), or undefined before it existed: its status since its
 * `lastTransitionTime`, and the other one before.
 */
function conditionHistory(o: K8sObject, type: string): (t: number) => string | undefined {
  const c = o.status?.conditions?.find((x: { type: string }) => x.type === type)
  const created = Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity
  const since = Date.parse(c?.lastTransitionTime ?? "") / 1000 || -Infinity
  const now = String(c?.status ?? "Unknown")
  return (t) => (t < created ? undefined : t >= since ? now : now === "True" ? "False" : "True")
}

/** A node's Ready status, as kube-state-metrics labels it ("true", "false", "unknown"). */
const nodeReadiness = (n: K8sObject) => {
  const at = conditionHistory(n, "Ready")
  return (t: number) => at(t)?.toLowerCase()
}

/**
 * A tool's own condition metric, summed: how many of its objects' `type`
 * condition had a status the query's `label` matcher (`="True"`,
 * `!="True"`) takes at each step. cert-manager's
 * `certmanager_certificate_ready_status` labels it `condition`; the External
 * Secrets Operator's `externalsecret_status_condition` and
 * `secretstore_status_condition`, `status`.
 */
function fakeConditionCount(cluster: string, group: string, kind: string, label: string, q: RangeQuery): PromMatrix {
  const takes = labelMatcher(q.query, label) ?? (() => true)
  const objects = all(cluster, kind)
    .filter((o) => parseApiVersion(o.apiVersion).group === group)
    .map((o) => conditionHistory(o, "Ready"))
  return countSeries(q, (t) => objects.filter((at) => at(t) !== undefined && takes(at(t)!)).length)
}

/**
 * The IDP's own `kubernetic_cluster_phase`, which the hub's Prometheus
 * scrapes: how many registered clusters were in a phase the query's `phase`
 * matcher takes at each step, as the status controller would have found
 * them. A cluster that doesn't answer has been Unreachable since its last
 * heartbeat and Ready before; one that does was Degraded while any node
 * wasn't Ready.
 */
function fakeClusterPhase(cluster: string, q: RangeQuery): PromMatrix {
  if (cluster !== HUB_CLUSTER) return { resultType: "matrix", result: [] }
  const takes = labelMatcher(q.query, "phase") ?? ((p) => p === "Ready")
  const clusters = all(HUB_CLUSTER, "Cluster")
    .filter(isIdpCluster)
    .map((c) => {
      const created = Date.parse(c.metadata.creationTimestamp ?? "") / 1000 || -Infinity
      const name = c.metadata.name
      if (probeStatus(name).phase === "Unreachable") {
        const since = Date.parse(c.status?.lastHeartbeat ?? "") / 1000 || -Infinity
        return (t: number) => (t < created ? undefined : t >= since ? "Unreachable" : "Ready")
      }
      const nodes = all(name, "Node").map(nodeReadiness)
      return (t: number) => (t < created ? undefined : nodes.some((n) => n(t) !== undefined && n(t) !== "true") ? "Degraded" : "Ready")
    })
  return countSeries(q, (t) => clusters.filter((phaseAt) => phaseAt(t) !== undefined && takes(phaseAt(t)!)).length)
}

/**
 * CloudNativePG's `cnpg_collector_postgres_version{cluster,full}`, which
 * each instance exports, counted as the CloudNativePG page counts it: Postgres
 * clusters by the major of `full` (`count by (major) (count by (namespace,
 * cluster, major) …)`). A cluster counts while one of its instance pods ran
 * (those gone too, until they went), at its image's version; a hibernated
 * one runs none. Only of the namespaces the query's matcher takes.
 */
function fakePostgresVersions(cluster: string, q: RangeQuery): PromMatrix {
  const instances = cnpgInstances(cluster, q).filter((i) => !Number.isNaN(Number(i.major)))
  const majors = [...new Set(instances.map((i) => i.major))].sort((a, b) => Number(a) - Number(b))
  return {
    resultType: "matrix",
    result: majors.map((m) => {
      const values: [number, string][] = []
      for (let t = q.start; t <= q.end; t += q.step) {
        const n = new Set(instances.filter((i) => i.major === m && i.from <= t && t <= i.until).map((i) => i.pg)).size
        if (n) values.push([t, String(n)])
      }
      return { metric: { major: m }, values }
    }),
  }
}

/**
 * The CloudNativePG instance pods of the query's namespaces whose exporter
 * Prometheus scrapes: those running, and those gone until they went. Each
 * with its cluster (`namespace/name`), its image's major version and when
 * it ran.
 */
function cnpgInstances(cluster: string, q: RangeQuery) {
  const inNs = labelMatcher(q.query, "namespace") ?? (() => true)
  const major = (p: K8sObject) => Number.parseInt(String(p.spec?.containers?.find((c: ContainerSpec) => c.name === "postgres")?.image ?? "").split(":").pop() ?? "", 10)
  return [
    ...all(cluster, "Pod")
      .filter((p) => p.status?.phase === "Running")
      .map((pod) => ({ pod, until: Infinity })),
    ...getDb().gonePods.filter((g) => g.cluster === cluster),
  ]
    .filter(({ pod }) => pod.metadata.labels?.["cnpg.io/podRole"] === "instance" && inNs(pod.metadata.namespace ?? ""))
    .map(({ pod, until }) => ({
      pod: pod.metadata.name,
      primary: pod.metadata.labels?.["cnpg.io/instanceRole"] === "primary",
      major: String(major(pod)),
      namespace: pod.metadata.namespace ?? "",
      name: pod.metadata.labels?.["cnpg.io/cluster"] ?? "",
      pg: `${pod.metadata.namespace}/${pod.metadata.labels?.["cnpg.io/cluster"]}`,
      from: Date.parse(pod.metadata.creationTimestamp ?? "") / 1000 || -Infinity,
      until,
    }))
}

/**
 * What Velero's server exports, read off the Backups, Restores and locations
 * there are, so nothing before the oldest:
 *
 * - Of its locations, how many it reaches, or whether it reaches one
 *   (`velero_backup_location_status_gauge{backup_location_name="…"}`).
 * - Of backups, a schedule's (`schedule="…"`) or all: how long since the last
 *   that completed (one series a schedule, `max by (schedule)`), how many
 *   ended how in the day before (`increase(…[1d])`), how long those took on
 *   average, the snapshots they took, and how many objects the last one has
 *   and their size, compressed.
 * - Of restores, how many ended how in the day before.
 */
function fakeVelero(cluster: string, q: RangeQuery): PromMatrix {
  const asks = (metric: string) => q.query.includes(metric)
  const seconds = (v: unknown) => Date.parse(String(v)) / 1000
  if (asks("velero_backup_location_status_gauge")) {
    const named = labelMatcher(q.query, "backup_location_name")
    const locations = veleroObjectsOf(cluster, "BackupStorageLocation").filter((l) => !named || named(l.metadata.name))
    if (!locations.length) return { resultType: "matrix", result: [] }
    const reached = locations.filter((l) => l.status?.phase === "Available").map((l) => seconds(l.metadata.creationTimestamp))
    return countSeries(q, (t) => reached.filter((from) => t >= from).length)
  }
  const restores = asks("velero_restore_")
  const inSchedule = (!restores && labelMatcher(q.query, "schedule")) || (() => true)
  const runs = veleroObjectsOf(cluster, restores ? "Restore" : "Backup")
    .map((b) => ({
      schedule: b.metadata.labels?.["velero.io/schedule-name"] ?? "",
      phase: String(b.status?.phase),
      // One refused never ran.
      from: seconds(b.status?.startTimestamp ?? b.metadata.creationTimestamp),
      at: seconds(b.status?.completionTimestamp ?? b.metadata.creationTimestamp),
      items: Number(b.status?.progress?.totalItems ?? 0),
      snapshots: { taken: Number(b.status?.csiVolumeSnapshotsCompleted ?? 0), tried: Number(b.status?.csiVolumeSnapshotsAttempted ?? 0) },
    }))
    .filter((b) => ["Completed", "PartiallyFailed", "Failed", "FailedValidation"].includes(b.phase) && inSchedule(b.schedule))
    .sort((a, b) => a.at - b.at)
  const day = (t: number) => runs.filter((b) => b.at <= t && b.at > t - 86_400)
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)
  const lastGood = (t: number, of = runs) => of.filter((b) => b.at <= t && b.phase === "Completed").pop()
  // How each counter's ended, a query summing those it names.
  const ends = Object.entries({ success_total: "Completed", partial_failure_total: "PartiallyFailed", _failure_total: "Failed", restore_failed_total: "Failed", validation_failure_total: "FailedValidation", validation_failed_total: "FailedValidation" })
    .filter(([m]) => asks(m === "_failure_total" ? "velero_backup_failure_total" : m))
    .map(([, phase]) => phase)
  const value: ((t: number) => number | undefined) | undefined = asks("velero_backup_duration_seconds")
    ? (t) => (day(t).length ? sum(day(t).map((b) => b.at - b.from)) / day(t).length : undefined)
    : asks("velero_backup_tarball_size_bytes")
      ? (t) => (lastGood(t) ? lastGood(t)!.items * 2300 : undefined)
      : asks("velero_backup_items_total")
        ? (t) => lastGood(t)?.items
        : asks("velero_csi_snapshot_success_total")
          ? (t) => sum(day(t).map((b) => b.snapshots.taken))
          : asks("velero_csi_snapshot_failure_total")
            ? (t) => sum(day(t).map((b) => b.snapshots.tried - b.snapshots.taken))
            : ends.length
              ? (t) => day(t).filter((b) => ends.includes(b.phase)).length
              : undefined
  const series = (metric: Record<string, string>, first: number | undefined, at: (t: number) => number | undefined) => {
    const values: [number, string][] = []
    for (let t = q.start; t <= q.end; t += q.step) {
      const v = first !== undefined && t >= first ? at(t) : undefined
      if (v !== undefined) values.push([t, String(v)])
    }
    return values.length ? [{ metric, values }] : []
  }
  if (asks("velero_backup_last_successful_timestamp")) {
    const since = (of: typeof runs) => (t: number) => (lastGood(t, of) ? t - lastGood(t, of)!.at : undefined)
    if (!asks("by (schedule)")) return { resultType: "matrix", result: series({}, runs[0]?.at, since(runs)) }
    const schedules = veleroObjectsOf(cluster, "Schedule").map((s) => s.metadata.name)
    return { resultType: "matrix", result: schedules.flatMap((schedule) => series({ schedule }, runs[0]?.at, since(runs.filter((b) => b.schedule === schedule)))) }
  }
  return { resultType: "matrix", result: value ? series({}, runs[0]?.at, value) : [] }
}

/**
 * Postgres' own figures, as each operator's exporter reports them of its
 * instances, and as an object's Metrics tab (`pod=~…`, its namespace) or a
 * Page's trend asks them:
 *
 * - CloudNativePG's default monitoring queries: `cnpg_backends_total`,
 *   `cnpg_pg_stat_database_xact_commit` and `…_xact_rollback{datname}`,
 *   `cnpg_pg_replication_lag`, `cnpg_pg_database_size_bytes{datname}`.
 * - Crunchy Data's pgMonitor (PGO's exporter): `ccp_connection_stats_total`,
 *   `ccp_stat_database_xact_commit` and `…_xact_rollback{dbname}`,
 *   `ccp_replication_lag_replay_time`, `ccp_database_size_bytes{dbname}`,
 *   `ccp_postmaster_uptime_seconds`, `ccp_postgresql_version_current` and
 *   `ccp_backrest_last_full_backup_time_since_completion_seconds`; and what
 *   a PostgresCluster's Metrics tab charts after pgMonitor's PG Details:
 *   connections by state and the longest idle in transaction, the cache hit
 *   ratio, transactions by database, rows, locks by `mode`, conflicts and
 *   deadlocks, the primary's byte lag by `replica`, WAL size and archiving,
 *   bgwriter's buffers (from Postgres 17 only allocated and cleaned), vacuum
 *   and analyze runs, and the way to wraparound.
 *
 * Counters are asked as a `rate`; lags and ages are seconds, the primary's
 * lag 0. Each instance answers for its databases (`postgres`, and those its
 * cluster declares) while it ran; its outer `sum`, `max`, `min` or
 * `count` (by `pod`, `namespace`, the database, `state`, `mode` or
 * `replica`) combines them, `count_values("major", …)` counts instances by
 * major version, and a database matcher narrows them. A query of a ratio
 * (the cache hit, `… / 100`) or a sum of rates (`* 60`, commits plus
 * rollbacks) is answered whole, as its result would be.
 */
function fakePostgresStats(cluster: string, q: RangeQuery): PromMatrix {
  const pgo = /\bccp_/.test(q.query)
  const db = pgo ? "dbname" : "datname"
  // The first that matches; pgMonitor's alone after the two exporters' common ones.
  const METRICS: [RegExp, string][] = [
    [/backends_total|connection_stats_total/, "backends"],
    [/connection_stats_(active|idle_in_txn|idle)\b/, "backends"],
    [/connection_stats_max_idle_in_txn_time/, "idleInTxn"],
    [/xact_commit.*xact_rollback/, "transactions"],
    [/xact_rollback/, "rollbacks"],
    [/xact_commit/, "commits"],
    [/replication_lag_size_bytes/, "lagBytes"],
    [/replication_lag/, "lag"],
    [/ccp_postmaster_uptime_seconds/, "uptime"],
    [/ccp_postgresql_version_current/, "version"],
    [/ccp_backrest_last_full_backup_time_since_completion_seconds/, "backupAge"],
    [/blks_hit/, "cacheHit"],
    [/ccp_stat_database_tup_/, "rows"],
    [/ccp_stat_database_(conflicts|deadlocks)/, "conflicts"],
    [/ccp_locks_count/, "locks"],
    [/ccp_wal_activity_total_size_bytes/, "wal"],
    [/ccp_archive_command_status_/, "archived"],
    [/ccp_stat_bgwriter_/, "buffers"],
    [/ccp_stat_user_tables_/, "vacuum"],
    [/ccp_transaction_wraparound_/, "wraparound"],
  ]
  const metric = METRICS.find(([re]) => re.test(q.query))?.[1] ?? "size"
  // Which column of the metric: a state, a kind of row, a buffer's writer…
  const column = /ccp_[a-z_]+?_(active|idle_in_txn|idle|returned|fetched|inserted|updated|deleted|conflicts|deadlocks|archived_count|failed_count|alloc|clean|checkpoint|backend_fsync|backend|autovacuum_count|autoanalyze_count|vacuum_count|analyze_count|towards_wraparound|towards_emergency_autovac)\b/.exec(q.query)?.[1]
  const inPod = labelMatcher(q.query, "pod") ?? (() => true)
  const inDb = labelMatcher(q.query, db) ?? (() => true)
  const instances = (pgo ? pgoInstances(cluster, q) : cnpgInstances(cluster, q)).filter((i) => inPod(i.pod))
  const pgs = new Map(
    (pgo ? all(cluster, "PostgresCluster").filter(isPgo) : all(cluster, "Cluster").filter(isCnpg)).map((c) => [`${c.metadata.namespace}/${c.metadata.name}`, c]),
  )
  const databases = (i: { namespace: string; name: string }) => {
    const pg = pgs.get(`${i.namespace}/${i.name}`)
    const declared = pgo
      ? ((pg?.spec?.users ?? []) as { databases?: string[] }[]).flatMap((u) => u.databases ?? [])
      : [
          String(pg?.spec?.bootstrap?.initdb?.database ?? "app"),
          ...all(cluster, "Database", i.namespace)
            .filter((d) => isCnpg(d) && d.spec?.cluster?.name === i.name && d.status?.applied)
            .map((d) => String(d.spec?.name)),
        ]
    return [...new Set(["postgres", ...declared])].filter(inDb)
  }
  const maxConnections = (pg: K8sObject | undefined) =>
    Number((pgo ? pg?.spec?.patroni?.dynamicConfiguration?.postgresql?.parameters?.max_connections : pg?.spec?.postgresql?.parameters?.max_connections) ?? 100)
  // When a cluster's last full backup before `t` completed: those its status lists, else the Sunday 01:00 schedule's.
  const lastFull = (pg: K8sObject | undefined, t: number) => {
    const done = [
      ...((pg?.status?.pgbackrest?.scheduledBackups ?? []) as { type?: string; completionTime?: string; succeeded?: number }[]).filter((b) => b.type === "full" && b.succeeded),
      ...(pg?.status?.pgbackrest?.manualBackup?.succeeded ? [pg.status.pgbackrest.manualBackup as { completionTime?: string }] : []),
    ]
      .map((b) => Date.parse(b.completionTime ?? "") / 1000)
      .filter((x) => x <= t)
    if (done.length) return Math.max(...done)
    const week = 7 * 86400
    // 1970-01-04 was a Sunday.
    return Math.floor((t - 3 * 86400 - 3600 - 1200) / week) * week + 3 * 86400 + 3600 + 1200
  }
  // The outer aggregation, and the label it keeps, if any.
  const op = /^\s*(sum|max|min|count)\b/.exec(q.query)?.[1] ?? "sum"
  const kept = new RegExp(`^\\s*${op} by \\((pod|namespace|datname|dbname|state|mode|replica)\\)`).exec(q.query)?.[1]
  // A ratio is each instance's alike, so the highest stands for them.
  const by = metric === "version" ? { op: "count", label: "major" } : { op: metric === "cacheHit" ? "max" : op, label: kept }
  const STATES = [["active", 0.2], ["idle", 0.72], ["idle in transaction", 0.08]] as const
  const series = new Map<string, [number, string][]>()
  for (let t = q.start; t <= q.end; t += q.step) {
    const minute = Math.floor(t / 60)
    const sums = new Map<string, number>()
    const add = (labels: Record<string, string>, v: number) => {
      const k = by.label ? (labels[by.label] ?? "") : ""
      const prev = sums.get(k)
      sums.set(k, by.op === "max" ? Math.max(prev ?? -Infinity, v) : by.op === "min" ? Math.min(prev ?? Infinity, v) : by.op === "count" ? (prev ?? 0) + 1 : (prev ?? 0) + v)
    }
    for (const i of instances) {
      if (t < i.from || t > i.until) continue
      const key = `${cluster}/${i.namespace}/${i.pod}`
      const pg = pgs.get(`${i.namespace}/${i.name}`)
      const own = { pod: i.pod, namespace: i.namespace, major: i.major }
      // Busier by day than by night, the primary most.
      const day = 0.6 + 0.4 * Math.sin(((t / 3600 - 6) / 24) * 2 * Math.PI)
      const busy = (i.primary ? 1 : 0.3) * day * (0.75 + 0.5 * noise(`${key}/load/${minute}`))
      if (metric === "lag") {
        // A replica's replay keeps up but for the odd hiccup, which takes seconds.
        const spike = noise(`${key}/lagspike/${Math.floor(t / 600)}`) < 0.04 ? 2 + 6 * noise(`${key}/lagsize/${minute}`) : 0
        add(own, i.primary ? 0 : 0.02 + 0.15 * busy * noise(`${key}/lag/${minute}`) + spike)
        continue
      }
      if (metric === "uptime" || metric === "version") {
        add(own, metric === "uptime" ? t - i.from : Number(i.major) * 10000)
        continue
      }
      if (metric === "backupAge") {
        if (pg?.spec?.backups?.pgbackrest) add(own, t - lastFull(pg, t))
        continue
      }
      // Now and then, for a few minutes: what is mostly 0 (a deadlock, a long idle transaction).
      const rare = (what: string, odds: number) => noise(`${key}/${what}/${Math.floor(t / 300)}`) < odds
      if (metric === "idleInTxn") {
        add(own, i.primary ? (rare("idletxn", 0.05) ? 20 + 280 * noise(`${key}/idletxnfor/${minute}`) : 2 * busy * noise(`${key}/idletxnms/${minute}`)) : 0)
        continue
      }
      if (metric === "lagBytes") {
        // The primary's, a series per replica it streams to, by its address.
        if (!i.primary) continue
        for (const r of instances.filter((o) => o.name === i.name && o.namespace === i.namespace && !o.primary && t >= o.from && t <= o.until)) {
          const spike = noise(`${key}/${r.pod}/bytespike/${Math.floor(t / 600)}`) < 0.04 ? 2 ** 20 * (4 + 60 * noise(`${key}/${r.pod}/bytesize/${minute}`)) : 0
          add({ ...own, replica: fakePodAddress(cluster, r.pod) }, Math.round(2 ** 10 * (1 + 60 * busy * noise(`${key}/${r.pod}/bytes/${minute}`)) + spike))
        }
        continue
      }
      if (metric === "wal") {
        // max_wal_size's 1GB, near it under load; a replica keeps less.
        add(own, 2 ** 30 * (i.primary ? 0.35 + 0.5 * busy : 0.2 + 0.1 * noise(`${key}/wal/${Math.floor(t / 3600)}`)))
        continue
      }
      if (metric === "archived") {
        // Segments a minute, archived by the primary; a failure the odd time pgBackRest's repository doesn't answer.
        if (!i.primary) continue
        add(own, column === "failed_count" ? (rare("archivefail", 0.02) ? 1 + Math.round(2 * noise(`${key}/archivefails/${minute}`)) : 0) : 0.5 + 3 * busy)
        continue
      }
      if (metric === "buffers") {
        // pg_stat_bgwriter keeps only allocated and cleaned from Postgres 17: the rest have no series.
        if (Number(i.major) >= 17 && column !== "alloc" && column !== "clean") continue
        const rate = { alloc: 220, clean: 25, checkpoint: 60, backend: 12, backend_fsync: 0 }[column ?? "alloc"] ?? 0
        add(own, rate * busy * (0.7 + 0.6 * noise(`${key}/${column}/${minute}`)))
        continue
      }
      if (metric === "vacuum") {
        // Runs a minute, on the primary (a replica vacuums nothing); by hand now and then.
        if (!i.primary) continue
        const auto = column === "autovacuum_count" ? 0.6 : column === "autoanalyze_count" ? 0.45 : 0
        add(own, auto ? auto * busy * (0.5 + noise(`${key}/${column}/${minute}`)) : rare(`${column}`, 0.03) ? 1 : 0)
        continue
      }
      if (metric === "wraparound") {
        // The oldest unfrozen XID climbs with the writes until an aggressive vacuum freezes it back,
        // every few days; emergency autovacuum at 200M of wraparound's 2.1B.
        const cycle = 4 * 86400 * (0.8 + 0.4 * noise(`${i.namespace}/${i.name}/freeze`))
        const xids = 15e6 + 170e6 * (((t + cycle * noise(`${i.namespace}/${i.name}/phase`)) % cycle) / cycle)
        add(own, column === "towards_emergency_autovac" ? xids / 200e6 : xids / 2.1e9)
        continue
      }
      const dbs = databases(i)
      dbs.forEach((name, n) => {
        // The first declared database (the app's) takes most of it; `postgres` little.
        const share = name === "postgres" ? 0.05 : n === 1 ? 0.8 : 0.15 / Math.max(1, dbs.length - 2)
        const labels = { ...own, [db]: name }
        const tps = 180 * busy * share
        const rollbacks = tps * 0.01 * (0.5 + noise(`${key}/rb/${minute}`))
        if (metric === "backends") {
          // pgMonitor's ccp_connection_stats_<state>, one state; else each by `state`.
          const only = column && { active: "active", idle: "idle", idle_in_txn: "idle in transaction" }[column]
          for (const [state, part] of STATES) if (!only || only === state) add({ ...labels, state }, Math.round(maxConnections(pg) * 0.3 * busy * share * part))
        } else if (metric === "commits" || metric === "rollbacks" || metric === "transactions") {
          add(labels, metric === "commits" ? tps : metric === "rollbacks" ? rollbacks : tps + rollbacks)
        } else if (metric === "cacheHit") {
          // Mostly from shared buffers; a cold or a big database dips.
          add(labels, 1 - (name === "postgres" ? 0.001 : 0.004 + 0.03 * noise(`${key}/${name}/miss/${Math.floor(t / 900)}`) ** 3))
        } else if (metric === "rows") {
          // Rows a second per transaction; a replica only reads.
          const per = { returned: 90, fetched: 25, inserted: 1.2, updated: 0.9, deleted: 0.25 }[column ?? "returned"] ?? 0
          if (i.primary || column === "returned" || column === "fetched") add(labels, tps * per * (0.8 + 0.4 * noise(`${key}/${name}/${column}/${minute}`)))
        } else if (metric === "conflicts") {
          // Recovery conflicts on a replica, deadlocks on the primary: the odd one, a second.
          if ((column === "conflicts") !== i.primary) add(labels, rare(`${name}/${column}`, 0.02) ? 0.01 + 0.03 * noise(`${key}/${name}/${column}/n/${minute}`) : 0)
        } else if (metric === "locks") {
          // Every mode, as pgMonitor lists them (0 when none is held); reads share, writes take row locks.
          const held: Record<string, number> = {
            accesssharelock: 40 * busy * share,
            rowsharelock: 0.5 * busy * share,
            rowexclusivelock: i.primary ? 12 * busy * share : 0,
            shareupdateexclusivelock: i.primary && rare(`${name}/vacuumlock`, 0.3) ? 1 : 0,
            sharelock: 0,
            sharerowexclusivelock: 0,
            exclusivelock: 0,
            accessexclusivelock: i.primary && rare(`${name}/ddl`, 0.02) ? 1 : 0,
          }
          for (const [mode, n] of Object.entries(held)) add({ ...labels, mode }, Math.round(n * (0.6 + 0.8 * noise(`${key}/${name}/${mode}/${minute}`))))
        } else {
          // Each a part of the volume, growing by the day.
          const volume = parseQuantity(pgo ? pg?.spec?.instances?.[0]?.dataVolumeClaimSpec?.resources?.requests?.storage : pg?.spec?.storage?.size) ?? 10 * 2 ** 30
          const created = Date.parse(pg?.metadata.creationTimestamp ?? "") / 1000 || i.from
          const base = name === "postgres" ? 0.002 : (n === 1 ? 0.25 : 0.04) * (0.5 + noise(`${i.namespace}/${i.name}/${name}/size`))
          add(labels, volume * base * (1 + 0.004 * Math.max(0, (t - created) / 86400)))
        }
      })
    }
    for (const [k, v] of sums) series.set(k, [...(series.get(k) ?? []), [t, String(v)]])
  }
  return { resultType: "matrix", result: [...series].map(([k, values]) => ({ metric: (by.label ? { [by.label]: k } : {}) as Record<string, string>, values })) }
}

/** A pod's address in its cluster's pod network, fixed by its name: what pg_stat_replication's `client_addr` says. */
function fakePodAddress(cluster: string, pod: string) {
  return `10.244.${Math.floor(noise(`${cluster}/${pod}/subnet`) * 64)}.${2 + Math.floor(noise(`${cluster}/${pod}/host`) * 250)}`
}

/**
 * PGO's instance pods of the query's namespaces whose exporter Prometheus
 * scrapes: those running, and those gone until they went. Each with its
 * cluster, whether Patroni made it the primary, its image's major version
 * and when it ran.
 */
function pgoInstances(cluster: string, q: RangeQuery) {
  const inNs = labelMatcher(q.query, "namespace") ?? (() => true)
  // crunchy-postgres:ubi9-16.10-2534
  const major = (p: K8sObject) => Number.parseInt(/-(\d+)\.\d+-\d+$/.exec(String(p.spec?.containers?.find((c: ContainerSpec) => c.name === "database")?.image ?? ""))?.[1] ?? "", 10)
  return [
    ...all(cluster, "Pod")
      .filter((p) => p.status?.phase === "Running")
      .map((pod) => ({ pod, until: Infinity })),
    ...getDb().gonePods.filter((g) => g.cluster === cluster),
  ]
    .filter(({ pod }) => pod.metadata.labels?.[pgoLabel("data")] === "postgres" && pod.metadata.labels?.[pgoLabel("crunchy-postgres-exporter")] === "true" && inNs(pod.metadata.namespace ?? ""))
    .map(({ pod, until }) => ({
      pod: pod.metadata.name,
      primary: pod.metadata.labels?.[pgoLabel("role")] === "master",
      major: String(major(pod)),
      namespace: pod.metadata.namespace ?? "",
      name: pod.metadata.labels?.[pgoLabel("cluster")] ?? "",
      from: Date.parse(pod.metadata.creationTimestamp ?? "") / 1000 || -Infinity,
      until,
    }))
}

/**
 * CloudNativePG's `cnpg_collector_up{cluster}`, which each instance exports
 * (1 while it reaches Postgres), as the CloudNativePG page asks it: `max by
 * (namespace, cluster)`, a series per Postgres cluster, while one of its
 * instances ran (absent while none did, as when no exporter is scraped).
 * Postgres stops answering now and then: on some days a few minutes, at a
 * time fixed by the cluster and day. Averaged over the query's window
 * (`avg_over_time(…[<n>s:])`), each step is the share of it Postgres
 * answered, so an outage counts however long the step.
 */
function fakePostgresUp(cluster: string, q: RangeQuery): PromMatrix {
  const instances = cnpgInstances(cluster, q)
  const pgs = [...new Map(instances.map((i) => [i.pg, i])).values()]
  const window = Number(/\[(\d+)s:\]/.exec(q.query)?.[1]) || q.step
  const DAY = 86400
  // The outage of a day, if it has one: about two days in five, 3 to 12 minutes.
  const outage = (pg: string, day: number) => {
    if (noise(`${cluster}/${pg}/${day}/down`) >= 0.4) return undefined
    const from = day * DAY + Math.floor(noise(`${cluster}/${pg}/${day}/at`) * DAY)
    return { from, to: from + 180 + Math.floor(noise(`${cluster}/${pg}/${day}/for`) * 540) }
  }
  const downIn = (pg: string, from: number, to: number) => {
    let down = 0
    for (let day = Math.floor(from / DAY); day <= Math.floor(to / DAY); day++) {
      const o = outage(pg, day)
      if (o) down += Math.max(0, Math.min(to, o.to) - Math.max(from, o.from))
    }
    return down
  }
  return {
    resultType: "matrix",
    result: pgs.map((pg) => {
      const own = instances.filter((i) => i.pg === pg.pg)
      const values: [number, string][] = []
      for (let t = q.start; t <= q.end; t += q.step) {
        if (!own.some((i) => i.from <= t && t <= i.until)) continue
        values.push([t, String(1 - downIn(pg.pg, t - window, t) / window)])
      }
      return { metric: { namespace: pg.namespace, cluster: pg.name }, values }
    }),
  }
}

/**
 * The GitHub API server's `kubernetic_github_pull_requests_*`, which
 * the hub's Prometheus scrapes, summed over the repositories the query's
 * `organization` and `repository` matchers take. `_open` is the pull
 * requests open now, each since it was opened. `_merged_total` and
 * `_closed_total` are answered only as an `increase(…[<n>s])`: how many
 * were merged, or closed without merging, in each window.
 */
function fakeGitHubPullRequests(cluster: string, q: RangeQuery): PromMatrix {
  if (cluster !== HUB_CLUSTER) return { resultType: "matrix", result: [] }
  const github = (o: K8sObject) => parseApiVersion(o.apiVersion).group === "github.portal.kubernetic.com"
  const inOrg = labelMatcher(q.query, "organization") ?? (() => true)
  const inRepo = labelMatcher(q.query, "repository") ?? (() => true)
  const repos = all(HUB_CLUSTER, "Repository").filter((o) => github(o) && inOrg(o.spec?.owner ?? "") && inRepo(o.spec?.name ?? ""))
  if (!repos.length) return { resultType: "matrix", result: [] }
  const total = /kubernetic_github_pull_requests_(merged|closed)_total/.exec(q.query)?.[1] as "merged" | "closed" | undefined
  if (total) {
    const window = Number(/increase\([^[]*\[(\d+)s\]/.exec(q.query)?.[1])
    if (!window) return { resultType: "matrix", result: [] }
    return countSeries(q, (t) => repos.reduce((n, r) => n + githubClosedBetween(r.spec.name, total, t - window, t), 0))
  }
  const names = new Set(repos.map((r) => `${r.spec.owner}/${r.spec.name}`))
  const opened = all(HUB_CLUSTER, "PullRequest")
    .filter((o) => github(o) && names.has(`${o.spec?.owner}/${o.spec?.repository}`))
    .map((o) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity)
  return countSeries(q, (t) => opened.filter((at) => t >= at).length)
}

/**
 * Gauges of objects in a state, summed, as kube-state-metrics and Argo CD
 * publish them: which kind a query is about, and whether one of its objects
 * is in the state the query counts (read from its label matchers).
 */
const STATE_METRICS: { metric: string; group: string; kind: string; inState: (o: K8sObject, query: string) => boolean }[] = [
  { metric: "kube_pod_status_phase", group: "", kind: "Pod", inState: (o, query) => (labelMatcher(query, "phase") ?? ((p) => p === "Running"))(o.status?.phase ?? "") },
  // `ready >= bool desired`: Available, or scaled down.
  { metric: "kube_deployment_status_replicas_ready", group: "apps", kind: "Deployment", inState: (o) => (o.status?.readyReplicas ?? 0) >= (o.spec?.replicas ?? 1) },
  { metric: "kube_statefulset_status_replicas_ready", group: "apps", kind: "StatefulSet", inState: (o) => (o.status?.readyReplicas ?? 0) >= (o.spec?.replicas ?? 1) },
  { metric: "kube_daemonset_status_number_ready", group: "apps", kind: "DaemonSet", inState: (o) => (o.status?.numberReady ?? 0) >= (o.status?.desiredNumberScheduled ?? 0) },
  // `kube_job_info` less `kube_job_failed`: the Jobs that haven't failed.
  { metric: "kube_job_info", group: "batch", kind: "Job", inState: (o) => !o.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Failed" && c.status === "True") },
  // `1 - kube_cronjob_spec_suspend`: the CronJobs that aren't suspended.
  { metric: "kube_cronjob_spec_suspend", group: "batch", kind: "CronJob", inState: (o) => !o.spec?.suspend },
  { metric: "kube_node_spec_unschedulable", group: "", kind: "Node", inState: (o) => o.spec?.unschedulable === true },
  { metric: "kube_persistentvolumeclaim_status_phase", group: "", kind: "PersistentVolumeClaim", inState: (o, query) => (labelMatcher(query, "phase") ?? (() => true))(o.status?.phase ?? "") },
  { metric: "kube_namespace_status_phase", group: "", kind: "Namespace", inState: (o, query) => (labelMatcher(query, "phase") ?? (() => true))(o.status?.phase ?? "") },
  // `count(kube_resourcequota_created)`: one series per quota.
  { metric: "kube_resourcequota_created", group: "", kind: "ResourceQuota", inState: () => true },
  { metric: "kube_service_info", group: "", kind: "Service", inState: () => true },
  { metric: "kube_ingress_info", group: "networking.k8s.io", kind: "Ingress", inState: () => true },
  { metric: "kube_configmap_info", group: "", kind: "ConfigMap", inState: () => true },
  { metric: "kube_secret_type", group: "", kind: "Secret", inState: (o, query) => (labelMatcher(query, "type") ?? (() => true))(o.type ?? "Opaque") },
  { metric: "kube_persistentvolume_status_phase", group: "", kind: "PersistentVolume", inState: (o, query) => (labelMatcher(query, "phase") ?? (() => true))(o.status?.phase ?? "") },
  {
    metric: "argocd_app_info",
    group: "argoproj.io",
    kind: "Application",
    inState: (o, query) => (labelMatcher(query, "health_status") ?? (() => true))(o.status?.health?.status ?? "") && (labelMatcher(query, "sync_status") ?? (() => true))(o.status?.sync?.status ?? ""),
  },
]

/**
 * One of `STATE_METRICS`: how many of the kind's objects in the query's
 * namespaces are in the state it counts, each since it was created. The fake
 * keeps no history of other changes, so the rest is as things are now.
 * With no objects of the kind there at all, there are no series to sum,
 * and like Prometheus it answers none rather than 0.
 */
function fakeStateCount(cluster: string, q: RangeQuery): PromMatrix | undefined {
  const m = STATE_METRICS.find((s) => new RegExp(`\\b${s.metric}\\b`).test(q.query))
  if (!m) return undefined
  const inNs = labelMatcher(q.query, "namespace") ?? (() => true)
  const objects = all(cluster, m.kind).filter((o) => parseApiVersion(o.apiVersion).group === m.group && inNs(o.metadata.namespace ?? ""))
  if (!objects.length) return { resultType: "matrix", result: [] }
  const created = objects.filter((o) => m.inState(o, q.query)).map((o) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity)
  return countSeries(q, (t) => created.filter((c) => t >= c).length)
}

/**
 * kube-state-metrics' `kube_node_status_capacity`, summed: the capacity of
 * the resources the query's `resource` matcher takes (labelled as it labels
 * them: `cpu`, `memory`, `ephemeral_storage`) over the nodes, each node's
 * since it was created.
 */
function fakeNodeCapacity(cluster: string, q: RangeQuery): PromMatrix {
  const takes = labelMatcher(q.query, "resource") ?? (() => true)
  const capacities = all(cluster, "Node").flatMap((n) => {
    const created = Date.parse(n.metadata.creationTimestamp ?? "") / 1000 || -Infinity
    return Object.entries<string>(n.status?.capacity ?? {})
      .filter(([resource]) => takes(resource.replace(/[-.\/]/g, "_")))
      .map(([, value]) => ({ created, value: parseQuantity(value) ?? 0 }))
  })
  return countSeries(q, (t) => capacities.filter((c) => t >= c.created).reduce((sum, c) => sum + c.value, 0))
}

// ------------------------------------------------------------------ KEDA's history

/** When a ScaledObject or ScaledJob ran, in seconds: from its creation until it was paused, if it is. */
const kedaSince = (o: K8sObject) => Date.parse(o.metadata.creationTimestamp ?? "") / 1000 || -Infinity
const kedaUntil = (o: K8sObject) => (o.metadata.annotations?.[PAUSED_SINCE] ? Date.parse(o.metadata.annotations[PAUSED_SINCE]) / 1000 : Infinity)
const lastActiveOf = (o: K8sObject) => Date.parse(o.status?.lastActiveTime ?? "") / 1000 || -Infinity
const kedaKey = (cluster: string, o: K8sObject, i: number) => `${cluster}/${o.metadata.namespace}/${o.metadata.name}/${i}`

/** The replicas (or Jobs) trigger `i` of `o` asked for at `t`, unrounded; undefined while KEDA couldn't read it, or wasn't. */
function kedaDemand(cluster: string, o: K8sObject, i: number, t: number): number | undefined {
  if (t < kedaSince(o) || t > kedaUntil(o) || conditionOf(o, "Ready") === "False") return undefined
  const key = kedaKey(cluster, o, i)
  // Failing since a trigger was last active: nothing is read from then on.
  if (conditionOf(o, "Fallback") === "True" && t > lastActiveOf(o)) return undefined
  if (conditionOf(o, "Active") === "False" && !isKedaPaused(o) && conditionOf(o, "Fallback") !== "True") return burstAt(key, lastActiveOf(o), t)
  const running = o.kind === "ScaledJob" ? 2 : Number(pausedCount(o) ?? scaleTarget(cluster, o)?.spec.replicas ?? 1)
  return demandAt(triggersOf(o)[i], key, Math.max(1, running), t)
}

/** The replicas of a ScaledObject's HPA at `t`; undefined before it had one, and while it is paused. */
function kedaReplicas(cluster: string, so: K8sObject, t: number): number | undefined {
  if (t < kedaSince(so) || t > kedaUntil(so) || conditionOf(so, "Ready") === "False") return undefined
  if (conditionOf(so, "Fallback") === "True" && t > lastActiveOf(so)) return Number(so.spec?.fallback?.replicas ?? 1)
  const asked = Math.max(...triggersOf(so).map((_, i) => kedaDemand(cluster, so, i, t) ?? 0))
  const min = Number(so.spec?.minReplicaCount ?? 0)
  if (min === 0 && conditionOf(so, "Active") === "False" && asked <= 0) return 0
  return Math.min(Number(so.spec?.maxReplicaCount ?? 100), Math.max(min, 1, Math.ceil(asked)))
}

/** A series of `f` over the query's steps, or none where it never has a value. */
function seriesOf(q: RangeQuery, metric: Record<string, string>, f: (t: number) => number | undefined): PromMatrix["result"] {
  const values: [number, string][] = []
  for (let t = q.start; t <= q.end; t += q.step) {
    const v = f(t)
    if (v !== undefined && Number.isFinite(v)) values.push([t, String(v)])
  }
  return values.length ? [{ metric, values }] : []
}

/** `f` of each of `items` summed at a time, or none where none of them has a value then. */
function sumAt<T>(items: T[], f: (item: T) => number | undefined): number | undefined {
  const values = items.map(f).filter((v): v is number => v !== undefined)
  return values.length ? values.reduce((a, b) => a + b, 0) : undefined
}

/** Requests a second the HTTP add-on's interceptor passes on for a route: with its workload's load, or in the bursts that wake it. */
function interceptorLoad(cluster: string, route: K8sObject, t: number): { rate: number; waking: boolean } | undefined {
  if (t < kedaSince(route)) return undefined
  const so = all(cluster, "ScaledObject", route.metadata.namespace).find((o) => isKeda(o) && triggersOf(o).some((x) => [x.metadata?.httpScaledObject, x.metadata?.interceptorRoute].includes(route.metadata.name)))
  const asked = so ? (kedaDemand(cluster, so, 0, t) ?? 0) : 0
  const { requestRate, concurrency } = route.spec?.scalingMetric ?? {}
  const each = Number(requestRate?.targetValue ?? concurrency?.targetValue ?? 100)
  return { rate: asked * each * 0.6, waking: asked > 0 && !!so && conditionOf(so, "Active") === "False" && t % 3600 < 600 }
}

/** The HTTP add-on's own metrics: requests, how long they took, how many are in flight and the wait for a first replica. */
function fakeInterceptor(cluster: string, q: RangeQuery): PromMatrix {
  const inNs = labelMatcher(q.query, "route_namespace") ?? (() => true)
  const named = labelMatcher(q.query, "route_name") ?? (() => true)
  const routes = all(cluster).filter((o) => isKedaHttp(o) && inNs(o.metadata.namespace ?? "") && named(o.metadata.name))
  const total = (t: number, f: (l: { rate: number; waking: boolean }, o: K8sObject) => number | undefined) => sumAt(routes, (o) => { const l = interceptorLoad(cluster, o, t); return l && f(l, o) })
  const wobble = (o: K8sObject, t: number, what: string) => 0.8 + 0.4 * noise(`${cluster}/${o.metadata.uid}/${what}/${Math.floor(t / 300)}`)
  // No requests, no quantile: Prometheus answers NaN, which charts leave out.
  const quantile = Number(/histogram_quantile\(([\d.]+)/.exec(q.query)?.[1] ?? 0.5)
  if (q.query.includes("interceptor_cold_start_duration_seconds")) return { resultType: "matrix", result: seriesOf(q, {}, (t) => total(t, (l, o) => (l.waking ? 4.5 * wobble(o, t, "cold") : undefined))) }
  if (q.query.includes("interceptor_request_duration_seconds")) {
    return { resultType: "matrix", result: seriesOf(q, {}, (t) => total(t, (l, o) => (l.rate > 0 ? (quantile > 0.9 ? (l.waking ? 3.2 : 0.21) : 0.042) * wobble(o, t, "took") : undefined))) }
  }
  if (q.query.includes("interceptor_request_concurrency")) return { resultType: "matrix", result: seriesOf(q, {}, (t) => total(t, (l, o) => Math.round(l.rate * 0.2 * wobble(o, t, "inflight")))) }
  const shares = { "200": 0.93, "304": 0.05, "404": 0.019, "502": 0.001 }
  return { resultType: "matrix", result: Object.entries(shares).flatMap(([code, share]) => seriesOf(q, { code }, (t) => total(t, (l, o) => l.rate * (code === "502" && l.waking ? 0.03 : share) * wobble(o, t, code)))) }
}

/** kube-state-metrics' replicas of one workload, by its name. */
const WORKLOAD_REPLICAS = /\bkube_(deployment|statefulset)_(?:status_|spec_)?replicas\{[^}]*\b\1=/

/**
 * What KEDA's operator says of itself, kube-state-metrics of the HPAs and Jobs
 * it makes and of what it scales, and its HTTP add-on's interceptor of the requests: from the same
 * load the HPAs report (`demandAt`), so the charts end at what the objects
 * say. A cluster without KEDA has no series.
 */
function fakeKeda(cluster: string, q: RangeQuery): PromMatrix {
  const matrix = (result: PromMatrix["result"]): PromMatrix => ({ resultType: "matrix", result })
  if (/\binterceptor_/.test(q.query)) return fakeInterceptor(cluster, q)
  if (q.query.includes("kube_horizontalpodautoscaler_")) {
    const inNs = labelMatcher(q.query, "namespace") ?? (() => true)
    const named = labelMatcher(q.query, "horizontalpodautoscaler") ?? (() => true)
    const sos = all(cluster, "ScaledObject").filter((o) => isKeda(o) && inNs(o.metadata.namespace ?? "") && named(hpaNameOf(o)))
    // What it asks for is there a moment later.
    const ahead = q.query.includes("_desired_replicas") ? 90 : 0
    return matrix(seriesOf(q, {}, (t) => sumAt(sos, (o) => kedaReplicas(cluster, o, Math.min(t + ahead, Date.now() / 1000)))))
  }
  // The workload's own count: what KEDA asked of it, and what it was left at while paused or failing.
  const workload = WORKLOAD_REPLICAS.exec(q.query)?.[1]
  if (workload) {
    const kind = workload === "deployment" ? "Deployment" : "StatefulSet"
    const inNs = labelMatcher(q.query, "namespace") ?? (() => true)
    const named = labelMatcher(q.query, workload) ?? (() => true)
    const workloads = all(cluster, kind).filter((o) => parseApiVersion(o.apiVersion).group === "apps" && inNs(o.metadata.namespace ?? "") && named(o.metadata.name))
    const ahead = q.query.includes("_status_replicas") ? 0 : 90
    return matrix(seriesOf(q, {}, (t) => sumAt(workloads, (o) => {
      if (t < kedaSince(o)) return undefined
      const so = all(cluster, "ScaledObject", o.metadata.namespace).find((x) => isKeda(x) && x.spec?.scaleTargetRef?.name === o.metadata.name && (x.spec.scaleTargetRef.kind ?? "Deployment") === kind)
      return (so && kedaReplicas(cluster, so, Math.min(t + ahead, Date.now() / 1000))) ?? Number(o.spec?.replicas ?? 1)
    })))
  }
  if (q.query.includes("kube_job_owner")) {
    const inNs = labelMatcher(q.query, "namespace") ?? (() => true)
    const named = labelMatcher(q.query, "owner_name") ?? (() => true)
    const jobs = all(cluster, "ScaledJob").filter((o) => isKeda(o) && inNs(o.metadata.namespace ?? "") && named(o.metadata.name))
    const runs = new Map(jobs.map((sj) => [sj, all(cluster, "Job", sj.metadata.namespace).filter((j) => j.metadata.ownerReferences?.some((r) => r.uid === sj.metadata.uid)).map((j) => {
      const failed = j.status?.conditions?.find((c: { type: string }) => c.type === "Failed")?.lastTransitionTime
      return { from: Date.parse(j.status?.startTime ?? "") / 1000, to: Date.parse(j.status?.completionTime ?? failed ?? "") / 1000 || Infinity }
    })]))
    return matrix(seriesOf(q, {}, (t) => sumAt(jobs, (sj) => {
      if (t < kedaSince(sj)) return undefined
      const kept = runs.get(sj)!
      // Jobs its history limit removed leave no object, only their series.
      if (t >= Math.min(...kept.map((r) => r.from))) return kept.filter((r) => r.from <= t && t < r.to).length
      const asked = kedaDemand(cluster, sj, 0, t)
      return asked === undefined ? undefined : Math.min(Number(sj.spec?.maxReplicaCount ?? 100), Math.round(asked))
    })))
  }
  const inNs = labelMatcher(q.query, "exported_namespace") ?? (() => true)
  if (q.query.includes("keda_cloudeventsource_events_emitted_total")) {
    const named = labelMatcher(q.query, "cloudeventsource") ?? (() => true)
    const sources = all(cluster).filter((o) => isKedaEventing(o) && named(o.metadata.name) && inNs(o.metadata.namespace ?? ""))
    return matrix(["emitted", "failed"].flatMap((state) => {
      const those = sources.filter((o) => (conditionOf(o, "Active") === "True") === (state === "emitted"))
      return seriesOf(q, { state }, (t) => sumAt(those, (o) => (t < kedaSince(o) ? undefined : noise(`${cluster}/${o.metadata.uid}/${Math.floor(t / 900)}`) > 0.7 ? 1 / 60 : 0)))
    }))
  }
  const type = labelMatcher(q.query, "type") ?? (() => true)
  const named = labelMatcher(q.query, "scaledObject") ?? (() => true)
  const objs = all(cluster).filter((o) => isKeda(o) && triggersOf(o).length && inNs(o.metadata.namespace ?? "") && named(o.metadata.name) && type(o.kind.toLowerCase()))
  if (q.query.includes("keda_scaled_object_paused")) {
    return matrix(seriesOf(q, {}, (t) => sumAt(objs.filter((o) => o.kind === "ScaledObject"), (o) => (t < kedaSince(o) ? undefined : Number(t > kedaUntil(o))))))
  }
  const triggers = objs.flatMap((o) => triggersOf(o).flatMap((t, i) => { const metric = metricName(t, i); return metric ? [{ o, t, i, metric }] : [] }))
  const failing = (o: K8sObject, t: number) => conditionOf(o, "Fallback") === "True" && t > lastActiveOf(o)
  const value = ({ o, t: trigger, i, metric }: (typeof triggers)[number], t: number): number | undefined => {
    const asked = kedaDemand(cluster, o, i, t)
    if (q.query.includes("keda_scaler_detail_errors_total")) {
      if (t < kedaSince(o) || t > kedaUntil(o) || conditionOf(o, "Ready") === "False") return undefined
      return failing(o, t) ? 1 / Number(o.spec?.pollingInterval ?? 30) : 0
    }
    if (asked === undefined) return undefined
    if (q.query.includes("keda_scaler_metrics_latency_seconds")) return (trigger.type === "cron" ? 0.0002 : 0.02) * (1 + 2 * noise(`${cluster}/${o.metadata.uid}/${metric}/${Math.floor(t / 60)}`))
    if (q.query.includes("keda_scaler_active")) return trigger.type === "cron" ? Number(asked > 1) : Number(asked > 0)
    return Math.round(asked * thresholdOf(trigger) * 10) / 10
  }
  // By object first, then summed: how many of them have an active trigger.
  if (/sum\s*\(\s*max by/.test(q.query)) return matrix(seriesOf(q, {}, (t) => sumAt(objs, (o) => { const own = triggers.filter((x) => x.o === o).map((x) => value(x, t)).filter((v): v is number => v !== undefined); return own.length ? Math.max(...own) : undefined })))
  return matrix(triggers.flatMap((x) => seriesOf(q, { metric: x.metric }, (t) => value(x, t))))
}

/** Which of the metrics the UI queries (`lib/promql.ts`) a PromQL query is about. */
function fakeMetricOf(query: string): "cpu" | "memory" | "throttled" | "received" | "sent" | "volumeUsed" | "inodes" | undefined {
  if (query.includes("kubelet_volume_stats_inodes_used")) return "inodes"
  if (query.includes("kubelet_volume_stats_used_bytes")) return "volumeUsed"
  if (query.includes("container_cpu_cfs_throttled_periods_total")) return "throttled"
  if (query.includes("container_cpu_usage_seconds_total")) return "cpu"
  if (query.includes("container_memory_working_set_bytes")) return "memory"
  if (query.includes("container_network_receive_bytes_total")) return "received"
  if (query.includes("container_network_transmit_bytes_total")) return "sent"
}

type ContainerSpec = { name: string; resources?: { requests?: { cpu?: string; memory?: string }; limits?: { cpu?: string; memory?: string } } }

/** The containers that run as long as the pod does: its own, and its sidecars, which are init containers that restart. */
const runningContainers = (p: K8sObject): (ContainerSpec & { restartPolicy?: string })[] => [...(p.spec?.containers ?? []), ...(p.spec?.initContainers ?? []).filter((c: { restartPolicy?: string }) => c.restartPolicy === "Always")]

/**
 * What a container uses in `minute` (since the epoch): what it asked for,
 * drifting minute by minute, a little CPU when it asked for none. The same
 * minute gives the same answer, so Prometheus' history (`queryRange`) ends
 * where metrics-server's now is.
 */
function containerUsage(podKey: string, c: ContainerSpec, minute: number): { cpu: number; memory: number } {
  // Between whole minutes, the way there: history at a 15s step is a curve, not stairs.
  const m = Math.floor(minute)
  const f = minute - m
  const at = (what: string) => noise(`${podKey}/${c.name}/${what}/${m}`) * (1 - f) + (f ? noise(`${podKey}/${c.name}/${what}/${m + 1}`) * f : 0)
  const cpu = (parseQuantity(c.resources?.requests?.cpu) ?? 0.01) * (0.3 + 0.6 * at("cpu"))
  const memory = (parseQuantity(c.resources?.requests?.memory) ?? 32 * 2 ** 20) * (0.55 + 0.5 * at("memory"))
  // Nothing runs past its limits: CPU is throttled at it, memory OOM-killed.
  return { cpu: Math.min(cpu, parseQuantity(c.resources?.limits?.cpu) ?? Infinity), memory: Math.min(memory, 0.97 * (parseQuantity(c.resources?.limits?.memory) ?? Infinity)) }
}

/** PodMetrics of every running pod on a Ready node, and NodeMetrics of those nodes. */
function metrics(cluster: string): { pods: K8sObject[]; nodes: K8sObject[] } {
  store(cluster) // throws as an unreachable cluster does
  const minute = Math.floor(Date.now() / 60_000)
  const readyNodes = all(cluster, "Node").filter((n) => n.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True"))
  const ready = new Set(readyNodes.map((n) => n.metadata.name))
  const perNode = new Map<string, { cpu: number; memory: number }>()
  const pods: K8sObject[] = []
  for (const pod of all(cluster, "Pod")) {
    const node = pod.spec?.nodeName
    if (!node || !ready.has(node) || pod.status?.phase !== "Running") continue
    const key = `${cluster}/${pod.metadata.namespace}/${pod.metadata.name}`
    const containers = runningContainers(pod).map((c) => {
      const { cpu, memory } = containerUsage(key, c, minute)
      const n = perNode.get(node) ?? { cpu: 0, memory: 0 }
      perNode.set(node, { cpu: n.cpu + cpu, memory: n.memory + memory })
      return { name: c.name, usage: { cpu: cpuText(cpu), memory: memoryText(memory) } }
    })
    pods.push({ apiVersion: `${METRICS_GROUP}/v1beta1`, kind: "PodMetrics", ...metricsMeta(pod.metadata.name, pod.metadata.namespace, pod.metadata.labels), containers })
  }
  const nodes = readyNodes.map<K8sObject>((node) => {
    const name = node.metadata.name
    const cpu = machineUsage(node, "cpu", perNode.get(name)?.cpu ?? 0)
    const memory = machineUsage(node, "memory", perNode.get(name)?.memory ?? 0)
    return { apiVersion: `${METRICS_GROUP}/v1beta1`, kind: "NodeMetrics", ...metricsMeta(name, undefined, node.metadata.labels), usage: { cpu: cpuText(cpu), memory: memoryText(memory) } }
  })
  return { pods, nodes }
}

/** A whole node's usage, from its pods': the system's own share (kubelet, runtime, OS) on top, and no more than it has. */
function machineUsage(node: K8sObject, field: "cpu" | "memory", pods: number): number {
  const system = field === "cpu" ? 0.08 : 380 * 2 ** 20
  return Math.min(parseQuantity(node.status?.capacity?.[field]) ?? Infinity, system + pods)
}

const metricsOf = (cluster: string, t: ResourceType) => metrics(cluster)[t.kind === "PodMetrics" ? "pods" : "nodes"]

function findObject(ref: ObjectRef): { t: ResourceType; obj: K8sObject } {
  const t = typeOf(ref.cluster, ref.group, ref.resource)
  const obj =
    t.group === METRICS_GROUP
      ? metricsOf(ref.cluster, t).find((o) => o.metadata.name === ref.name && (!t.namespaced || o.metadata.namespace === ref.namespace))
      : (store(ref.cluster).get(keyOf(t.group, t.resource, t.namespaced ? ref.namespace : undefined, ref.name)) ?? builtInOf(ref.cluster, t, ref.name))
  if (!obj) throw new ApiError(404, "NotFound", `${t.group ? `${t.resource}.${t.group}` : t.resource} "${ref.name}" not found${ref.namespace ? ` in namespace "${ref.namespace}"` : ""} in cluster ${ref.cluster}`)
  return { t, obj }
}

/** Gives `out` its row's cells and, as the backend does, when they were printed if one says how long ago something was. */
function setCells(out: ClusterObject, cells: Record<string, unknown>) {
  out.$cells = cells
  if (Object.values(cells).some((v) => typeof v === "string" && v.endsWith(" ago)"))) out.$printedAt = new Date().toISOString()
}

/** `obj` as a metadata-only answer has it: its metadata and its row's cells, nothing else. */
function metadataRow(cluster: string, t: ResourceType, obj: K8sObject): ClusterObject {
  const out = tagged(cluster, { apiVersion: obj.apiVersion, kind: obj.kind, metadata: { ...obj.metadata } } as K8sObject)
  // As the backend does: a Secret's values are in the copy `kubectl apply` keeps.
  if (t.group === "" && t.kind === "Secret" && obj.metadata.annotations) {
    const { "kubectl.kubernetes.io/last-applied-configuration": _applied, ...annotations } = obj.metadata.annotations
    void _applied
    out.metadata.annotations = annotations
  }
  const cells = tableCells(t, obj)
  if (cells) setCells(out, cells)
  return out
}

/** What the user may `verb` of `q` in one cluster; throws as the API server would. */
function listCluster(a: EffectiveAccess, verb: "list" | "watch", cluster: string, q: ListQuery & { name?: string; [WHOLE]?: true }): ClusterObject[] {
  const s = store(cluster)
  const t = typeOf(cluster, q.group, q.resource)
  authorize(a, verb, cluster, t, t.namespaced ? q.namespace || undefined : undefined)
  const items: ClusterObject[] = []
  // A list's objects come as the rows of the type's table; one object watched by name comes alone,
  // unless its metadata is all it may be.
  const partial = q.name ? metadataOnly(q) : listMetadataOnly(q)
  const row = (obj: K8sObject): ClusterObject => {
    if (partial) return metadataRow(cluster, t, obj)
    const out = tagged(cluster, obj)
    const cells = q.name ? undefined : tableCells(t, out)
    if (cells) setCells(out, cells)
    return out
  }
  for (const obj of t.group === METRICS_GROUP ? metricsOf(cluster, t) : s.values()) {
    const { group } = parseApiVersion(obj.apiVersion)
    if (group !== t.group || obj.kind !== t.kind) continue
    // A namespace's packages are those of the cluster's own catalogs too.
    if (q.namespace && t.namespaced && obj.metadata.namespace !== q.namespace && t.group !== PACKAGES_GROUP) continue
    if (q.named && obj.metadata.name !== q.named) continue
    if (q.name && obj.metadata.name !== q.name) continue
    if (!matchesLabelSelector(obj.metadata.labels, q.labelSelector)) continue
    if (!can(a, "get", { cluster, group: t.group, resource: t.resource, namespace: obj.metadata.namespace, namespaced: t.namespaced })) continue
    items.push(row(obj))
  }
  // The built-ins the hub holds no copy of.
  for (const obj of cluster === HUB_CLUSTER && t.group === IDP_GROUP ? getDb().builtIns.values() : []) {
    if (obj.kind !== t.kind || !isOriginal(cluster, t, obj.metadata.name)) continue
    if ((q.name && obj.metadata.name !== q.name) || (q.named && obj.metadata.name !== q.named)) continue
    if (!matchesLabelSelector(obj.metadata.labels, q.labelSelector)) continue
    if (!can(a, "get", { cluster, group: t.group, resource: t.resource, namespaced: false })) continue
    items.push(row(obj))
  }
  return items
}

// ------------------------------------------------------------------ watch
//
// The fake keeps no history of changes. Instead a list's resourceVersion names
// a snapshot of what it returned, and a watch diffs what it would list now
// against it every WATCH_PERIOD_MS, sending the difference as events. Old
// snapshots are forgotten, and a watch from one of them fails with 410, as a
// real watch does from a version etcd has compacted away.

const WATCH_PERIOD_MS = 1_000
const MAX_SNAPSHOTS = 2_000

type Snapshot = Map<string, string>

const snapshotKey = (o: K8sObject) => `${o.metadata.namespace ?? ""}/${o.metadata.name}`
/** What a change is told by: the object, not its row's cells, whose durations move though nothing changed. */
const snapshotJson = (o: K8sObject) => JSON.stringify({ ...o, $cells: undefined, $printedAt: undefined })

/** Remembers `items` as they are now, returning the resourceVersion that names them. */
function snapshot(items: ClusterObject[] | Snapshot): string {
  const d = getDb()
  const snap = items instanceof Map ? items : new Map(items.map((o) => [snapshotKey(o), snapshotJson(o)]))
  const rv = `fake-${++d.snapshotSeq}`
  d.snapshots.set(rv, snap)
  if (d.snapshots.size > MAX_SNAPSHOTS) d.snapshots.delete(d.snapshots.keys().next().value!)
  return rv
}

function watchFake(target: WatchTarget, h: WatchHandlers): () => void {
  const d = getDb()
  const baselines = new Map<string, Snapshot>()
  let expired: string | undefined
  for (const [cluster, rv] of Object.entries(target.resourceVersions)) {
    const snap = d.snapshots.get(rv)
    // One object watched from a list's version: of that list, only it.
    const key = `${target.namespace ?? ""}/${target.name}`
    if (snap && target.name) baselines.set(cluster, new Map(snap.has(key) ? [[key, snap.get(key)!]] : []))
    else if (snap) baselines.set(cluster, new Map(snap))
    // An object's own resourceVersion: start from "unknown", so the first round sends its state as it is now.
    else if (target.name) baselines.set(cluster, new Map([[`${target.namespace ?? ""}/${target.name}`, ""]]))
    else expired = cluster
  }

  let stopped = false
  const stop = () => {
    stopped = true
    clearInterval(timer)
  }
  const fail = (err: ApiError) => {
    if (stopped) return
    stop()
    h.onError(err)
  }
  const round = () => {
    if (stopped || config.latency === Infinity) return
    if (expired || getDb() !== d) return fail(new ApiError(410, "Expired", `too old resource version${expired ? ` in cluster ${expired}` : ""}`))
    if (config.fail) return fail(new ApiError(config.fail.status, "InternalError", config.fail.message))
    if (target.group === METRICS_GROUP || target.group === PACKAGES_GROUP) return fail(new ApiError(405, "MethodNotAllowed", `the server does not allow this method on the requested resource (${target.resource}.${target.group})`))
    tick()
    const a = access()
    for (const [cluster, base] of baselines) {
      let items: ClusterObject[]
      try {
        items = listCluster(a, "watch", cluster, target)
      } catch (err) {
        return fail(err as ApiError)
      }
      const now: Snapshot = new Map(items.map((o) => [snapshotKey(o), snapshotJson(o)]))
      const rows = new Map(items.map((o) => [snapshotKey(o), o]))
      let changed = false
      for (const [k, json] of now) {
        if (base.get(k) === json) continue
        changed = true
        h.onEvent({ type: base.has(k) ? "MODIFIED" : "ADDED", cluster, object: structuredClone(rows.get(k)!) })
      }
      for (const [k, json] of base) {
        if (now.has(k)) continue
        changed = true
        const [namespace, name] = k.split("/")
        const t = typeOf(cluster, target.group, target.resource)
        const last = json ? JSON.parse(json) : { apiVersion: t.group ? `${t.group}/${t.version}` : t.version, kind: t.kind, metadata: { name, namespace: namespace || undefined }, $cluster: cluster }
        h.onEvent({ type: "DELETED", cluster, object: last })
      }
      baselines.set(cluster, now)
      if (changed) h.onEvent({ type: "BOOKMARK", cluster, resourceVersion: snapshot(now) })
      if (stopped) return
    }
  }
  const timer = setInterval(round, WATCH_PERIOD_MS)
  setTimeout(round, config.latency === Infinity ? 0 : config.latency)
  return stop
}

/**
 * A running container writes a line every second or few, from now: the fake
 * keeps no log history to replay since `sinceTime`. One that isn't running
 * (any more) ends the stream, as the API server does.
 */
function followFake(ref: ObjectRef, container: string, sinceTime: string, h: LogStreamHandlers): () => void {
  const r = rng(`follow/${ref.cluster}/${ref.namespace}/${ref.name}/${container}/${sinceTime}`)
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  const next = () => {
    if (stopped || config.latency === Infinity) return
    tick()
    let pod: K8sObject
    try {
      const { t, obj } = findObject(ref)
      authorize(access(), "get", ref.cluster, t, ref.namespace)
      pod = obj
    } catch (err) {
      stopped = true
      return h.onError(err as ApiError)
    }
    if (!pod.status?.containerStatuses?.find((c: { name: string }) => c.name === container)?.state?.running) {
      stopped = true
      return h.onEnd()
    }
    const image = pod.spec.containers.find((c: { name: string }) => c.name === container)?.image ?? ""
    h.onLines([logLine(pod, container, image, r, new Date().toISOString(), all(ref.cluster).filter(isLogged))])
    timer = setTimeout(next, r.int(700, 3_000))
  }
  timer = setTimeout(next, config.latency)
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

// ------------------------------------------------------------------ API

export const fakeServer = {
  personas: () => PERSONAS,

  whoami: () =>
    respond(() => ({ user: currentUser, access: access() })),

  // Personas never lose their login: there is nothing to renew.
  login: (_cluster: string) => respond(() => undefined),

  discovery: (cluster: string) =>
    respond(() => {
      store(cluster)
      return typesFor(cluster)
    }),

  // The hub counts whether or not its own Cluster is registered yet.
  license: () =>
    respond<License | null>(() => {
      if (config.clusterLimit === undefined) return null
      const names = new Set([HUB_CLUSTER, ...all(HUB_CLUSTER, "Cluster").filter(isIdpCluster).map((c) => c.metadata.name)])
      return { free: true, clusters: { limit: config.clusterLimit, registered: names.size } }
    }),

  updates: () => respond<Updates>(() => config.updates ?? { checked: false }),

  checkUpdates: () => respond<Updates>(() => (config.updates = { ...config.updates, checked: true })),

  // Nothing to replace here: it stays at its first step.
  installUpdate: () =>
    respond(() => {
      const latest = config.updates?.latest
      if (!latest?.installable) throw new ApiError(405, "MethodNotAllowed", "this portal doesn't install its own updates")
      config.updates = { checked: true, latest: { ...latest, install: { phase: "downloading", percent: 0 } } }
    }),

  // As kubeconfig mode sees it: the hub, then a context per cluster of the fleet.
  clusterCandidates: () =>
    respond<ClusterCandidate[]>(() =>
      [...FLEET]
        .sort((a, b) => Number(b.name === HUB_CLUSTER) - Number(a.name === HUB_CLUSTER) || a.name.localeCompare(b.name))
        .map((c) => ({ name: c.name, server: c.spec.server, provider: c.spec.provider, hub: c.name === HUB_CLUSTER })),
    ),

  // Only the queries the UI writes (`lib/promql.ts`, and the seed's views and pages): nodes Ready and their capacity, kube-state-metrics' and Argo CD's object states (`STATE_METRICS`), the IDP's clusters by phase, GitHub's pull requests open and merged or closed in a window, CloudNativePG's Clusters by major version and up, and a Cluster's connections, transactions, replication lag and database sizes; Crunchy PGO's (pgMonitor's `ccp_*`) the same, its instances' uptime, versions and last full backup, and what pgMonitor's PG Details charts; cert-manager's and ESO's Ready conditions; Sealed Secrets' Synced ones, and how often unsealing was tried and failed; Velero's backups of a schedule and the locations it reaches; KEDA's triggers, the replicas of what it scales, the Jobs its ScaledJobs run, the events it sends and its HTTP add-on's requests (`fakeKeda`); CPU, memory, throttling or network of pods of a namespace or a node, summed or by container, pod or namespace; a node's own (`id="/"`).
  queryRange: (cluster: string, q: RangeQuery) =>
    respond<PromMatrix>(() => {
      const a = access()
      const obj = all(HUB_CLUSTER, "Cluster").find((c) => isIdpCluster(c) && c.metadata.name === cluster)
      if (!obj || !can(a, "get", { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "clusters", namespaced: false })) {
        throw new ApiError(404, "NotFound", `clusters.portal.kubernetic.com "${cluster}" not found`)
      }
      if (q.source && !SOURCE_NAME.test(q.source)) throw new ApiError(422, "Invalid", `metrics source "${q.source}" is neither namespace/name nor a DNS label`)
      // The entry named so, else (one it doesn't name too) the default, as `domain.ClusterMetricsOf`.
      const list = metricsSources(obj.spec?.metrics)
      const picked = (q.source ? list.find((s) => s.name === q.source) : undefined) ?? defaultSource(list)
      if (!list.length) throw new ApiError(404, "NotFound", `cluster ${cluster} has no monitoring set up: its Cluster's spec.metrics names no Service`)
      if (!picked) throw new ApiError(404, "NotFound", `cluster ${cluster} has no default metrics source: mark one of its Cluster's spec.metrics default: true`)
      const where = `spec.metrics[${list.indexOf(picked)}]`
      const { service: svc, route } = picked
      if (route && !route.host) throw new ApiError(404, "NotFound", `cluster ${cluster} has no monitoring set up: its Cluster's ${where}.route needs a namespace, a name and a host`)
      if (!svc && !route) throw new ApiError(404, "NotFound", `cluster ${cluster} has no monitoring set up: its Cluster's ${where} names no Service`)
      store(cluster)
      // A Route's querier asks get on prometheuses/api there; as far as AccessPolicies tell, reading its namespace's Services.
      const target = route ? route.namespace : svc!.namespace
      if (!can(a, "get", { cluster, group: "", resource: "services", namespace: target, namespaced: true })) {
        throw route
          ? new ApiError(403, "Forbidden", `Forbidden (user=${currentUser.username}, verb=get, resource=prometheuses, subresource=api)`)
          : new ApiError(403, "Forbidden", `services "${svc!.name}" is forbidden: cannot get resource "services/proxy" in the namespace "${target}"`)
      }
      if (q.query.includes("kube_node_status_condition")) return fakeNodeCondition(cluster, q)
      if (q.query.includes("kube_node_status_capacity")) return fakeNodeCapacity(cluster, q)
      const state = fakeStateCount(cluster, q)
      if (state) return state
      if (q.query.includes("kubernetic_cluster_phase")) return fakeClusterPhase(cluster, q)
      if (q.query.includes("kubernetic_github_pull_requests_")) return fakeGitHubPullRequests(cluster, q)
      if (/velero_(backup|restore|csi_snapshot)_/.test(q.query)) return fakeVelero(cluster, q)
      if (q.query.includes("cnpg_collector_postgres_version")) return fakePostgresVersions(cluster, q)
      if (q.query.includes("cnpg_collector_up")) return fakePostgresUp(cluster, q)
      if (/cnpg_(backends_total|pg_stat_database_xact_|pg_replication_lag|pg_database_size_bytes)|ccp_(connection_stats_|stat_database_|replication_lag_|database_size_bytes|postmaster_uptime_seconds|postgresql_version_current|backrest_last_full_backup_time_since_completion_seconds|locks_count|wal_activity_|archive_command_status_|stat_bgwriter_|stat_user_tables_|transaction_wraparound_)/.test(q.query)) return fakePostgresStats(cluster, q)
      if (q.query.includes("certmanager_certificate_ready_status")) return fakeConditionCount(cluster, "cert-manager.io", "Certificate", "condition", q)
      if (q.query.includes("externalsecret_status_condition")) return fakeConditionCount(cluster, "external-secrets.io", "ExternalSecret", "status", q)
      if (q.query.includes("secretstore_status_condition")) return fakeConditionCount(cluster, "external-secrets.io", "SecretStore", "status", q)
      if (q.query.includes("argo_workflows_")) return fakeArgoWorkflows(cluster, q)
      if (q.query.includes("tekton_pipelines_controller_")) return fakeTekton(cluster, q)
      if (/\b(rollout_info|analysis_run_info)/.test(q.query)) return fakeRollouts(cluster, q)
      if (/\bkn_(revision|eventing)_/.test(q.query)) return fakeKnative(cluster, q)
      if (/\b(metallb|frrk8s)_/.test(q.query)) return fakeMetallb(cluster, q)
      if (/\b(kafka|strimzi)_/.test(q.query)) return fakeStrimzi(cluster, q)
      if (/\blonghorn_/.test(q.query)) return fakeLonghorn(cluster, q)
      if (/\bcapi_/.test(q.query)) return fakeClusterApi(cluster, q)
      if (/\b(cluster_operator|mco|mapi|haproxy)_/.test(q.query)) return fakeOpenShift(cluster, q)
      if (q.query.includes("trivy_")) return fakeTrivy(cluster, q)
      if (/\bcsv_succeeded\b/.test(q.query)) return fakeOlm(cluster, q)
      if (q.query.includes("gatekeeper_")) return fakeGatekeeper(cluster, q)
      if (q.query.includes("otelcol_")) return fakeCollectors(cluster, q)
      if (q.query.includes("sealed_secrets_controller_")) return fakeSealedSecrets(cluster, q)
      if (/\bkeda_|\binterceptor_|\bkube_horizontalpodautoscaler_|\bkube_job_owner\b/.test(q.query) || WORKLOAD_REPLICAS.test(q.query)) return fakeKeda(cluster, q)
      if (/\bkarpenter_/.test(q.query)) return fakeKarpenter(cluster, q)
      if (/\b(node_publish_error|rotation_reconcile(_error)?)_total\b/.test(q.query)) return fakeSecretsStore(cluster, q)
      const field = fakeMetricOf(q.query)
      const ns =/namespace="([^"]*)"/.exec(q.query)?.[1]
      if (field === "volumeUsed" || field === "inodes") {
        const claim = /persistentvolumeclaim="([^"]*)"/.exec(q.query)?.[1]
        if (claim !== undefined) return fakeVolumeStats(cluster, ns ?? "", claim, field, q)
        // Every mounted claim, a series each, by the labels the query keeps.
        const claims = labelMatcher(q.query, "persistentvolumeclaim") ?? (() => true)
        return {
          resultType: "matrix",
          result: all(cluster, "PersistentVolumeClaim", ns).filter((c) => claims(c.metadata.name)).flatMap((c) =>
            fakeVolumeStats(cluster, c.metadata.namespace ?? "", c.metadata.name, field, q).result.map((r) => ({
              ...r,
              metric: { namespace: c.metadata.namespace ?? "", persistentvolumeclaim: c.metadata.name },
            })),
          ),
        }
      }
      // Undo PromQL's string escaping: what is left is a name, or an RE2 alternation.
      const unescape = (v: string | undefined) => v?.replace(/\\\\/g, "\\").replace(/\\"/g, '"')
      const podRe = unescape(/pod=~"((?:[^"\\]|\\.)*)"/.exec(q.query)?.[1])
      const podName = unescape(/pod="((?:[^"\\]|\\.)*)"/.exec(q.query)?.[1])
      const nodeName = unescape(/node="((?:[^"\\]|\\.)*)"/.exec(q.query)?.[1])
      if (!field) return { resultType: "matrix", result: [] }
      // A node's root cgroup (`id="/"`): the whole machine, its pods and the system's share, while it is Ready.
      const node = nodeName === undefined ? undefined : all(cluster, "Node").find((n) => n.metadata.name === nodeName)
      const machine = /id="\/"/.test(q.query) && (field === "cpu" || field === "memory") ? field : undefined
      if (nodeName !== undefined && (!node || (machine && !node.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True")))) {
        return { resultType: "matrix", result: [] }
      }
      // Without a namespace, pod or node matcher, every pod: a fleet-wide or namespace-wide query.
      const matches = (p: K8sObject) =>
        (nodeName === undefined || p.spec?.nodeName === nodeName) &&
        (podName !== undefined ? p.metadata.name === podName : podRe !== undefined ? new RegExp(`^(?:${podRe})$`).test(p.metadata.name) : true)
      const container = /[{,]container="([^"]+)"/.exec(q.query)?.[1]
      // The label a `sum by (…)` keeps: a series each.
      const groupBy = /sum by \((container|pod|namespace)\)/.exec(q.query)?.[1]
      // Pods that ran and are gone too, until they went, as Prometheus keeps them.
      const pods = [
        ...all(cluster, "Pod", ns)
          .filter((p) => p.status?.phase === "Running")
          .map((pod) => ({ pod, until: Infinity })),
        ...getDb().gonePods.filter((g) => g.cluster === cluster && (!ns || g.pod.metadata.namespace === ns)),
      ].filter(({ pod }) => matches(pod))
      const series = new Map<string, [number, string][]>()
      for (let t = q.start; t <= q.end; t += q.step) {
        const sums = new Map<string, number>()
        for (const { pod: p, until } of pods) {
          if (Date.parse(p.metadata.creationTimestamp ?? "") / 1000 > t || t > until) continue
          const key = `${cluster}/${p.metadata.namespace}/${p.metadata.name}`
          const minute = t / 60
          if (field === "received" || field === "sent") {
            // The pod's interfaces: about 4 MB/s a requested core, busier as its CPU is.
            const cpu = (p.spec?.containers ?? []).reduce((n: number, c: ContainerSpec) => n + containerUsage(key, c, minute).cpu, 0)
            const v = cpu * 4e6 * (field === "received" ? 1 : 0.35) * (0.7 + 0.6 * noise(`${key}/${field}/${Math.floor(minute)}`))
            const k = groupBy === "pod" ? p.metadata.name : groupBy === "namespace" ? (p.metadata.namespace ?? "") : ""
            sums.set(k, (sums.get(k) ?? 0) + v)
            continue
          }
          for (const c of runningContainers(p)) {
            if (container !== undefined && c.name !== container) continue
            const u = containerUsage(key, c, minute)
            let v: number
            if (field === "throttled") {
              // Only a CPU limit throttles, and more the nearer usage runs to it.
              const limit = parseQuantity(c.resources?.limits?.cpu)
              v = limit ? Math.min(1, Math.max(0, (u.cpu / limit - 0.45) * 1.4)) * (0.6 + 0.8 * noise(`${key}/${c.name}/throttle/${Math.floor(minute)}`)) : 0
            } else v = u[field]
            const k = groupBy === "container" ? c.name : groupBy === "pod" ? p.metadata.name : groupBy === "namespace" ? (p.metadata.namespace ?? "") : ""
            sums.set(k, (sums.get(k) ?? 0) + v)
          }
        }
        if (node && machine && Date.parse(node.metadata.creationTimestamp ?? "") / 1000 <= t) sums.set("", machineUsage(node, machine, sums.get("") ?? 0))
        for (const [k, v] of sums) series.set(k, [...(series.get(k) ?? []), [t, String(v)]])
      }
      return { resultType: "matrix", result: [...series].map(([k, values]) => ({ metric: (groupBy ? { [groupBy]: k } : {}) as Record<string, string>, values })) }
    }),

  discoverMetrics: (cluster: string) =>
    respond<MetricsCandidate[]>(() => {
      const a = access()
      const services = typeOf(cluster, "", "services")
      store(cluster)
      authorize(a, "list", cluster, services)
      const found = metricsCandidates(coreServices(cluster))
      // OpenShift's querier by its Route, in place of its Services: the Route and the router's CA read as the user, as far as AccessPolicies tell.
      const openshift: MetricsCandidate[] = []
      if (isOpenShiftMonitoring(found)) {
        const route = { namespace: OPENSHIFT_MONITORING, name: OPENSHIFT_QUERIER, host: "" }
        if (!can(a, "get", { cluster, group: "", resource: "services", namespace: OPENSHIFT_MONITORING, namespaced: true })) {
          openshift.push({ kind: "thanos", route, reachable: false, message: `you may not read its Route, which registering it needs: that takes get on routes in ${OPENSHIFT_MONITORING}` })
        } else {
          openshift.push({ kind: "thanos", route: { ...route, host: `${OPENSHIFT_QUERIER}-${OPENSHIFT_MONITORING}.apps.${cluster}.example.com` }, reachable: true, version: "0.41.0" })
        }
      }
      return [
        ...openshift,
        ...found
          .filter((c) => !openshift.length || c.service.namespace !== OPENSHIFT_MONITORING)
          .map((c) => {
            const ns = c.service.namespace
            // services/proxy, as far as AccessPolicies tell: reading the namespace's Services.
            if (!can(a, "get", { cluster, group: "", resource: "services", namespace: ns, namespaced: true })) {
              return { ...c, reachable: false, message: `you may not reach it through the API server: that takes get on services/proxy in ${ns}` }
            }
            const prom = all(cluster, "Prometheus", ns).find((p) => parseApiVersion(p.apiVersion).group === "monitoring.coreos.com")
            return { ...c, reachable: true, version: String(prom?.spec?.version ?? "v3.5.0").replace(/^v/, "") }
          }),
      ]
    }),

  sealingControllers: (cluster: string) =>
    respond<SealingController[]>(() => {
      const a = access()
      const services = typeOf(cluster, "", "services")
      store(cluster)
      authorize(a, "list", cluster, services)
      return coreServices(cluster)
        .filter((s) => s.metadata.labels?.["app.kubernetes.io/name"] === "sealed-secrets")
        .map((s) => {
          const at = { namespace: s.metadata.namespace!, name: s.metadata.name }
          // services/proxy, as far as AccessPolicies tell: reading the namespace's Services.
          if (can(a, "get", { cluster, group: "", resource: "services", namespace: at.namespace, namespaced: true })) return { ...at, certificate: SEALING_CERTIFICATE }
          return { ...at, message: `you may not reach it through the API server: that takes get on services/proxy in ${at.namespace}` }
        })
    }),

  list: (q: ListQuery) =>
    respond<ListResult>(() => {
      const a = access()
      const fanOut = q.cluster.includes("*")
      const clusters = fanOut ? registeredClusters().filter((c) => glob(q.cluster, c)) : [q.cluster]
      const items: ClusterObject[] = []
      const errors: ClusterError[] = []
      const resourceVersions: Record<string, string> = {}
      // The type's table, as each cluster that answered prints it.
      const columns: TableColumn[] = []
      let forbidden: ApiError | undefined
      for (const cluster of clusters) {
        try {
          const got = listCluster(a, "list", cluster, q)
          items.push(...got)
          resourceVersions[cluster] = snapshot(got)
          for (const c of tableColumns(typeOf(cluster, q.group, q.resource))) if (!columns.some((x) => x.name === c.name)) columns.push(c)
        } catch (err) {
          if (!fanOut) throw err
          const e = err as ApiError
          // A fan-out skips clusters the user can't see or that don't serve the type.
          if (e.status === 403) forbidden ??= e
          if (e.status === 403 || e.status === 404) continue
          errors.push({ cluster, status: e.status, reason: e.reason, message: e.message })
        }
      }
      // Unless none answered and one refused: an empty list would pass its 403 off as "there are none".
      if (forbidden && !Object.keys(resourceVersions).length && !errors.length) throw forbidden
      items.sort((x, y) => (x.metadata.namespace ?? "").localeCompare(y.metadata.namespace ?? "") || x.metadata.name.localeCompare(y.metadata.name) || x.$cluster.localeCompare(y.$cluster))
      return { items, columns, errors, resourceVersions }
    }),

  watch: (target: WatchTarget, h: WatchHandlers): (() => void) => watchFake(target, h),

  get: (ref: ObjectRef) =>
    respond(() => {
      const { t, obj } = findObject(ref)
      authorize(access(), "get", ref.cluster, t, ref.namespace)
      return metadataOnly(ref) ? metadataRow(ref.cluster, t, obj) : tagged(ref.cluster, obj)
    }),

  create: (cluster: string, input: K8sObject) =>
    respond(() => {
      store(cluster)
      const obj = stripClientFields(input)
      const t = typeOfKind(cluster, obj.apiVersion, obj.kind)
      if (t.namespaced) obj.metadata.namespace ||= "default"
      else delete obj.metadata.namespace
      authorize(access(), "create", cluster, t, obj.metadata.namespace)
      // As the backend and the API server do: a name left out is the generateName (the kind's, with neither) and a suffix.
      if (!obj.metadata.name) {
        obj.metadata.generateName ||= `${obj.kind.toLowerCase()}-`
        obj.metadata.name = `${obj.metadata.generateName}${getDb().r.hash(5)}`
      }
      validate(t, obj)
      if (t.namespaced && obj.kind !== "Namespace" && !all(cluster, "Namespace").some((n) => n.metadata.name === obj.metadata.namespace)) {
        throw new ApiError(404, "NotFound", `namespaces "${obj.metadata.namespace}" not found in cluster ${cluster}`)
      }
      admitKeda(cluster, obj)
      admitKyverno(cluster, obj)
      admitGatekeeper(cluster, obj)
      const key = keyOf(t.group, t.resource, obj.metadata.namespace, obj.metadata.name)
      if (store(cluster).has(key)) {
        throw new ApiError(409, "AlreadyExists", `${t.group ? `${t.resource}.${t.group}` : t.resource} "${obj.metadata.name}" already exists`)
      }
      const r = getDb().r
      obj.metadata = { ...obj.metadata, uid: uid(r), resourceVersion: String(r.int(10_000, 9_999_999)), generation: 1, creationTimestamp: new Date().toISOString() }
      obj.metadata.annotations = { ...obj.metadata.annotations, "portal.kubernetic.com/created-by": currentUser.email }
      put(cluster, obj)
      onCreate(cluster, obj)
      notifyMonitoring(cluster, obj)
      return tagged(cluster, obj)
    }),

  update: (cluster: string, input: K8sObject): Promise<ClusterObject> => {
    const t = typeOfKind(cluster, input.apiVersion, input.kind)
    // Changing a built-in the hub holds no copy of creates the copy: a customization.
    if (isOriginal(cluster, t, input.metadata.name)) return fakeServer.create(cluster, customization(input))
    return respond(() => {
      const obj = stripClientFields(input)
      const { obj: current } = findObject({ cluster, group: t.group, version: t.version, resource: t.resource, namespace: obj.metadata.namespace, name: obj.metadata.name })
      authorize(access(), "update", cluster, t, obj.metadata.namespace)
      validate(t, obj)
      if (obj.metadata.resourceVersion && obj.metadata.resourceVersion !== current.metadata.resourceVersion) {
        throw new ApiError(409, "Conflict", `Operation cannot be fulfilled on ${t.resource} "${obj.metadata.name}": the object has been modified; please apply your changes to the latest version and try again`)
      }
      admitKeda(cluster, obj)
      admitKyverno(cluster, obj)
      admitGatekeeper(cluster, obj)
      const imageChanged = JSON.stringify(current.spec?.template?.spec?.containers?.map((c: { image: string }) => c.image)) !== JSON.stringify(obj.spec?.template?.spec?.containers?.map((c: { image: string }) => c.image))
      const specChanged = JSON.stringify(current.spec) !== JSON.stringify(obj.spec)
      const next: K8sObject = {
        ...obj,
        metadata: { ...obj.metadata, uid: current.metadata.uid, creationTimestamp: current.metadata.creationTimestamp, resourceVersion: current.metadata.resourceVersion, generation: (current.metadata.generation ?? 1) + (specChanged ? 1 : 0) },
        status: current.status,
      }
      keepInternal(current, next)
      if (imageChanged && next.metadata.annotations) delete next.metadata.annotations["fake.kubernetic.com/fault"]
      bump(next)
      put(cluster, next)
      if (specChanged || obj.operation) reconcile(cluster, next)
      notifyMonitoring(cluster, next)
      return tagged(cluster, next)
    })
  },

  apply: (cluster: string, input: K8sObject): Promise<ClusterObject> => {
    const obj = stripClientFields(input)
    const t = typeOfKind(cluster, obj.apiVersion, obj.kind)
    const namespace = t.namespaced ? obj.metadata.namespace || "default" : undefined
    if (!store(cluster).has(keyOf(t.group, t.resource, namespace, obj.metadata.name))) return fakeServer.create(cluster, obj)
    return respond(() => {
      const { obj: current } = findObject({ cluster, group: t.group, version: t.version, resource: t.resource, namespace, name: obj.metadata.name })
      authorize(access(), "patch", cluster, t, namespace)
      const { status: _s, ...applied } = obj
      void _s
      const next = applyMerge(structuredClone(current), applied) as K8sObject
      next.metadata = { ...next.metadata, uid: current.metadata.uid, name: current.metadata.name, namespace: current.metadata.namespace, resourceVersion: current.metadata.resourceVersion, creationTimestamp: current.metadata.creationTimestamp }
      next.status = current.status
      keepInternal(current, next)
      validate(t, next)
      admitKeda(cluster, next)
      admitKyverno(cluster, next)
      admitGatekeeper(cluster, next)
      admitCollector(current, next)
      const specChanged = JSON.stringify(current.spec) !== JSON.stringify(next.spec)
      if (specChanged) next.metadata.generation = (current.metadata.generation ?? 1) + 1
      bump(next)
      put(cluster, next)
      if (specChanged) reconcile(cluster, next)
      notifyMonitoring(cluster, next)
      return tagged(cluster, next)
    })
  },

  patchStatus: (ref: ObjectRef, status: Record<string, unknown>): Promise<ClusterObject> =>
    respond(() => {
      const { t, obj } = findObject(ref)
      if (t.group === IDP_GROUP) throw new ApiError(405, "MethodNotAllowed", `the status of the portal's own ${t.resource} is written by its controllers`)
      authorize(access(), "patch", ref.cluster, { ...t, resource: `${t.resource}/status` }, ref.namespace)
      const next = mergePatch(structuredClone(obj), { status }) as K8sObject
      bump(next)
      put(ref.cluster, next)
      reconcile(ref.cluster, next)
      return tagged(ref.cluster, next)
    }),

  patch: (ref: ObjectRef, patch: Record<string, unknown>): Promise<ClusterObject> => {
    const t = typeOf(ref.cluster, ref.group, ref.resource)
    const original = isOriginal(ref.cluster, t, ref.name) ? builtInOf(ref.cluster, t, ref.name) : undefined
    if (original) return fakeServer.create(ref.cluster, customization(mergePatch(structuredClone(original), patch) as K8sObject))
    return respond(() => {
      const { obj } = findObject(ref)
      authorize(access(), "patch", ref.cluster, t, ref.namespace)
      // A patch naming a resourceVersion is made only on that version, as the API server does.
      const rv = (patch.metadata as { resourceVersion?: string } | undefined)?.resourceVersion
      if (rv && rv !== obj.metadata.resourceVersion) {
        throw new ApiError(409, "Conflict", `Operation cannot be fulfilled on ${t.resource} "${ref.name}": the object has been modified; please apply your changes to the latest version and try again`)
      }
      const next = mergePatch(structuredClone(obj), patch) as K8sObject
      next.metadata.uid = obj.metadata.uid
      next.metadata.name = obj.metadata.name
      validate(t, next)
      admitKeda(ref.cluster, next)
      admitKyverno(ref.cluster, next)
      admitGatekeeper(ref.cluster, next)
      admitCollector(obj, next)
      const imageChanged = JSON.stringify(obj.spec?.template?.spec?.containers?.map((c: { image: string }) => c.image)) !== JSON.stringify(next.spec?.template?.spec?.containers?.map((c: { image: string }) => c.image))
      if (imageChanged && next.metadata.annotations) delete next.metadata.annotations["fake.kubernetic.com/fault"]
      if (JSON.stringify(obj.spec) !== JSON.stringify(next.spec)) next.metadata.generation = (obj.metadata.generation ?? 1) + 1
      bump(next)
      put(ref.cluster, next)
      reconcile(ref.cluster, next)
      notifyMonitoring(ref.cluster, next)
      return tagged(ref.cluster, next)
    })
  },

  remove: (ref: ObjectRef) =>
    respond(() => {
      const { t, obj } = findObject(ref)
      authorize(access(), "delete", ref.cluster, t, ref.namespace)
      if (isOriginal(ref.cluster, t, ref.name)) throw refusedDelete(t, ref.name)
      cascadeDelete(ref.cluster, obj)
      if (t.namespaced && obj.kind !== "Event") {
        put(ref.cluster, makeEvent(ctxFor(ref.cluster), obj, "Normal", "Deleted", `Deleted by ${currentUser.email} via Kubernetic`, { ageMs: 0, source: "kubernetic" }))
      }
    }),

  logs: (ref: ObjectRef, container: string, previous = false) =>
    respond(() => {
      const { t, obj } = findObject(ref)
      authorize(access(), "get", ref.cluster, t, ref.namespace)
      if (previous) {
        const ended = obj.status?.containerStatuses?.find((c: { name: string }) => c.name === container)?.lastState?.terminated
        if (!ended) throw new ApiError(400, "BadRequest", `previous terminated container "${container}" in pod "${ref.name}" not found`)
        // Another run, other lines.
        const then = { ...obj, metadata: { ...obj.metadata, uid: `${obj.metadata.uid}/previous` } }
        return fakeLogs(then, container, all(ref.cluster).filter(isLogged), undefined, Date.parse(ended.finishedAt))
      }
      return fakeLogs(obj, container, all(ref.cluster).filter(isLogged))
    }),

  followLogs: (ref: ObjectRef, container: string, sinceTime: string, h: LogStreamHandlers): (() => void) => followFake(ref, container, sinceTime, h),

  exec: (ref: ObjectRef, container: string, command: string[]) =>
    respond(() => {
      const { t, obj } = findObject(ref)
      // Kubernetes checks exec as `create` on the subresource: reading a pod never grants a shell in it.
      authorize(access(), "create", ref.cluster, { ...t, resource: "pods/exec" }, ref.namespace)
      void command
      const running = obj.status?.containerStatuses?.find((c: { name: string }) => c.name === container)?.state?.running
      if (!obj.spec.containers.some((c: { name: string }) => c.name === container)) {
        throw new ApiError(400, "BadRequest", `container ${container} is not valid for pod ${ref.name}`)
      }
      if (!running) throw new ApiError(400, "BadRequest", `unable to upgrade connection: container not found ("${container}")`)
      return fakeExec(obj, container)
    }),

  licenses: () => respond(() => FAKE_LICENSES),

  portForwards: () =>
    respond(() => {
      notLocal()
      return [...portForwards.values()]
    }),

  startPortForward: (target: PortForwardTarget, localPort?: number) =>
    respond<PortForward>(() => {
      notLocal()
      const { pod, port, number } = resolveForward(target)
      authorize(access(), "create", target.cluster, { ...typeOf(target.cluster, "", "pods"), resource: "pods/portforward" }, target.namespace)
      const taken = new Set([...portForwards.values()].map((f) => f.localPort))
      if (localPort && taken.has(localPort)) throw new ApiError(409, "Conflict", `port ${localPort} on 127.0.0.1 is in use`)
      let local = localPort || (number >= 1024 && !taken.has(number) ? number : 0)
      while (!local || taken.has(local)) local = 49152 + Math.floor(Math.random() * 16000)
      const f: PortForward = {
        id: Math.random().toString(16).slice(2, 14),
        target: { ...target, object: target.object || (target.service ? `service/${target.service}` : `pod/${target.pod}`) },
        address: "127.0.0.1",
        localPort: local,
        pod,
        podPort: port,
        phase: "Active",
        started: new Date().toISOString(),
      }
      portForwards.set(f.id, f)
      return f
    }),

  reconnectPortForward: (id: string) =>
    respond<PortForward>(() => {
      notLocal()
      const f = portForwards.get(id)
      if (!f) throw new ApiError(404, "NotFound", `no port forward ${id}`)
      if (f.phase !== "Reconnecting" && f.phase !== "Failed") return f
      const { pod, port } = resolveForward(f.target)
      const next: PortForward = { ...f, pod, podPort: port, phase: "Active", message: undefined, lastError: undefined }
      portForwards.set(id, next)
      return next
    }),

  stopPortForward: (id: string) =>
    respond(() => {
      notLocal()
      if (!portForwards.delete(id)) throw new ApiError(404, "NotFound", `no port forward ${id}`)
    }),
}

// ------------------------------------------------------------ port forwards

/** What the fake pretends to listen on, as the portal run locally does; nothing really listens. */
const portForwards = new Map<string, PortForward>()

function notLocal() {
  if (!LOCAL_MODE) throw new ApiError(405, "MethodNotAllowed", "port forwarding listens on this machine: only the portal run locally (auth.mode kubeconfig) does it")
}

const isNumber = (p: string) => /^\d+$/.test(p)

/** A container port of a pod, by number or name, as the backend finds it. */
function containerPort(pod: K8sObject, port: string): number {
  if (isNumber(port)) return Number(port)
  for (const c of pod.spec?.containers ?? []) {
    const p = c.ports?.find((p: { name?: string }) => p.name === port)
    if (p) return p.containerPort
  }
  throw new ApiError(422, "Invalid", `pod ${pod.metadata.name} has no port named ${port}`)
}

/** The pod and port a forward goes to, as `kubectl port-forward` finds them (`app/portforward.go`). */
function resolveForward(t: PortForwardTarget): { pod: string; port: number; number: number } {
  const ref = (resource: string, name: string): ObjectRef => ({ cluster: t.cluster, group: "", version: "v1", resource, namespace: t.namespace, name })
  if (t.pod) {
    const { obj } = findObject(ref("pods", t.pod))
    if (obj.status?.phase !== "Running") throw new ApiError(422, "Invalid", `pod ${t.pod} is not running (${obj.status?.phase})`)
    const port = containerPort(obj, t.port)
    return { pod: t.pod, port, number: port }
  }
  let selector = t.selector ?? ""
  let target = t.port
  let number = 0
  if (t.service) {
    const { obj } = findObject(ref("services", t.service))
    const sel: Record<string, string> = obj.spec?.selector ?? {}
    if (!Object.keys(sel).length) throw new ApiError(422, "Invalid", `service ${t.service} has no selector: there is no pod to forward to`)
    selector = Object.entries(sel).map(([k, v]) => `${k}=${v}`).join(",")
    const sp = obj.spec?.ports?.find((p: { name?: string; port: number }) => p.name === t.port || String(p.port) === t.port)
    if (!sp) throw new ApiError(422, "Invalid", `service ${t.service} has no port ${t.port}`)
    if (sp.protocol && sp.protocol !== "TCP") throw new ApiError(422, "Invalid", `port ${t.port} of service ${t.service} is ${sp.protocol}: only TCP is forwarded`)
    number = sp.port
    target = String(sp.targetPort ?? sp.port)
  }
  const pods = all(t.cluster, "Pod", t.namespace)
    .filter((p) => matchesLabelSelector(p.metadata.labels, selector) && p.status?.phase === "Running")
    .sort((a, b) => a.metadata.name.localeCompare(b.metadata.name))
  const pod = pods[0]
  if (!pod) throw new ApiError(422, "Invalid", `no running pod of ${t.object ?? t.service} to forward to`)
  const port = containerPort(pod, target)
  return { pod: pod.metadata.name, port, number: number || port }
}

