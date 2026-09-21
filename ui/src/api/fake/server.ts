// An in-memory, multi-cluster Kubernetes API that behaves like the real IDP
// backend: it fans lists out across clusters, enforces AccessPolicies, rejects
// invalid writes, and runs tiny "controllers" so scaling, restarting, deleting
// pods and syncing Argo CD applications visibly change the fleet.

import { parseAllDocuments } from "yaml"
import { HUB_CLUSTER, IDP_GROUP, type AccessPolicy } from "../idp"
import { ApiError, type ClusterError, type ClusterObject, type K8sObject, type ListQuery, type ListResult, type ObjectRef, type ResourceType, type User } from "../types"
import { can, effectiveAccess, glob, type EffectiveAccess } from "@/lib/access"
import { matchesLabelSelector, parseApiVersion } from "@/lib/k8s"
import { validateTheme } from "@/lib/theme"
import { fakeLogs } from "./logs"
import {
  makeEvent,
  makePod,
  makePvc,
  makeReplicaSet,
  podStateForReplica,
  setPodState,
  templateHash,
  workloadStatus,
  type BuildCtx,
  type PodState,
} from "./objects"
import { ago, rng, uid, type Rng } from "./rand"
import { BUILTIN_TYPES } from "./registry"
import { FLEET } from "./seed/fleet"
import { generateFleet } from "./seed/generate"
import { PERSONAS } from "./seed/users"

const idpManifests = import.meta.glob("./seed/idp/*.yaml", { query: "?raw", import: "default", eager: true }) as Record<string, string>

// ------------------------------------------------------------------ config

export interface FakeBackendConfig {
  /** Milliseconds per request. `Infinity` never resolves (loading states). */
  latency: number
  /** Fail every request with this error (error states). */
  fail?: { status: number; message: string }
}

const config: FakeBackendConfig = { latency: 180 }

export function configureFakeBackend(c: Partial<FakeBackendConfig>) {
  config.latency = c.latency ?? 180
  config.fail = c.fail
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
}

let db: Db | undefined

const keyOf = (group: string, resource: string, ns: string | undefined, name: string) => `${group}/${resource}/${ns ?? ""}/${name}`

function seed(): Db {
  const generated = generateFleet()
  const d: Db = { stores: new Map(), unreachable: new Set(), scheduled: [], r: rng("server") }
  db = d
  for (const c of FLEET) {
    d.stores.set(c.name, new Map())
    if (c.unreachable) d.unreachable.add(c.name)
  }
  for (const [cluster, objects] of generated) {
    // CRDs first so their types resolve.
    const sorted = [...objects].sort((a, b) => Number(b.kind === "CustomResourceDefinition") - Number(a.kind === "CustomResourceDefinition"))
    for (const obj of sorted) put(cluster, obj)
  }
  for (const [file, text] of Object.entries(idpManifests)) {
    for (const doc of parseAllDocuments(text)) {
      const obj = doc.toJS() as K8sObject | null
      if (!obj?.kind) continue
      obj.metadata.uid ??= uid(d.r)
      obj.metadata.resourceVersion ??= "1"
      obj.metadata.generation ??= 1
      obj.metadata.creationTimestamp ??= ago(30 * 86_400_000)
      obj.metadata.annotations = { ...obj.metadata.annotations, "idp.kubernetic.io/source": file.replace("./seed/", "") }
      put(HUB_CLUSTER, obj)
    }
  }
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
  if (!s) throw new ApiError(404, "NotFound", `cluster "${cluster}" is not registered with the IDP`)
  if (getDb().unreachable.has(cluster)) {
    const c = FLEET.find((x) => x.name === cluster)
    throw new ApiError(503, "ServiceUnavailable", `cluster ${cluster} is unreachable: Get "${c?.spec.server ?? cluster}/api": dial tcp: i/o timeout`)
  }
  return s
}

function typesFor(cluster: string): ResourceType[] {
  const crds = [...(getDb().stores.get(cluster)?.values() ?? [])].filter((o) => o.kind === "CustomResourceDefinition")
  return [
    ...BUILTIN_TYPES,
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

function typeOfKind(cluster: string, apiVersion: string, kind: string): ResourceType {
  const { group } = parseApiVersion(apiVersion)
  const t = typesFor(cluster).find((x) => x.group === group && x.kind === kind)
  if (!t) throw new ApiError(400, "BadRequest", `no matches for kind "${kind}" in version "${apiVersion}" in cluster ${cluster}`)
  return t
}

function put(cluster: string, obj: K8sObject) {
  const t = typeOfKind(cluster, obj.apiVersion, obj.kind)
  getDb().stores.get(cluster)!.set(keyOf(t.group, t.resource, t.namespaced ? obj.metadata.namespace : undefined, obj.metadata.name), obj)
}

function drop(cluster: string, obj: K8sObject) {
  const t = typeOfKind(cluster, obj.apiVersion, obj.kind)
  getDb().stores.get(cluster)!.delete(keyOf(t.group, t.resource, t.namespaced ? obj.metadata.namespace : undefined, obj.metadata.name))
}

function all(cluster: string, kind?: string, ns?: string): K8sObject[] {
  return [...(getDb().stores.get(cluster)?.values() ?? [])].filter((o) => (!kind || o.kind === kind) && (!ns || o.metadata.namespace === ns))
}

// ------------------------------------------------------------------ access

function access(): EffectiveAccess {
  const policies = all(HUB_CLUSTER, "AccessPolicy") as AccessPolicy[]
  return effectiveAccess(currentUser, policies)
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
}

function startPod(cluster: string, owner: K8sObject, template: K8sObject["spec"], name: string, finalState: PodState) {
  const ctx = ctxFor(cluster)
  const blocked = finalState === "Unschedulable" || finalState === "UnboundPVC"
  const pod = makePod(ctx, owner, template, name, blocked ? finalState : "ContainerCreating", 0)
  put(cluster, pod)
  put(cluster, makeEvent(ctx, pod, "Normal", "Scheduled", `Successfully assigned ${pod.metadata.namespace}/${name} to ${pod.spec.nodeName ?? "?"}`, { ageMs: 0, source: "default-scheduler" }))
  if (!blocked) {
    schedule(1800 + ctx.r.int(0, 2500), () => {
      const live = all(cluster, "Pod", pod.metadata.namespace).find((p) => p.metadata.uid === pod.metadata.uid)
      if (!live) return
      setPodState(ctx.r, live, finalState)
      bump(live)
      put(cluster, makeEvent(ctx, live, finalState === "Running" ? "Normal" : "Warning", finalState === "Running" ? "Started" : "BackOff", finalState === "Running" ? `Started container ${live.spec.containers[0].name}` : `Back-off restarting failed container ${live.spec.containers[0].name}`, { ageMs: 0 }))
    })
  }
}

function reconcileDeployment(cluster: string, d: K8sObject) {
  const ctx = ctxFor(cluster)
  const hash = templateHash(d.spec.template)
  const sets = ownedBy(cluster, "ReplicaSet", d)
  let rs = sets.find((x) => x.metadata.labels?.["pod-template-hash"] === hash)
  const want = Number(d.spec.replicas ?? 1)
  const fault = d.metadata.annotations?.["fake.kubernetic.io/fault"]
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

function reconcileStatefulSet(cluster: string, s: K8sObject) {
  const ctx = ctxFor(cluster)
  const want = Number(s.spec.replicas ?? 1)
  const fault = s.metadata.annotations?.["fake.kubernetic.io/fault"]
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
  if (!obj.operation) return
  obj.status = { ...obj.status, operationState: { phase: "Running", message: "one or more tasks are running", startedAt: new Date().toISOString(), operation: obj.operation } }
  delete obj.operation
  schedule(2500, () => {
    const live = all(HUB_CLUSTER, "Application", "argocd").find((a) => a.metadata.uid === obj.metadata.uid)
    if (!live) return
    const unreachable = getDb().unreachable.has(live.spec.destination.name)
    const now = new Date().toISOString()
    live.status = {
      ...live.status,
      sync: { ...live.status.sync, status: unreachable ? "Unknown" : "Synced" },
      operationState: unreachable
        ? { phase: "Error", message: `failed to connect to cluster ${live.spec.destination.name}: i/o timeout`, startedAt: live.status.operationState.startedAt, finishedAt: now }
        : { phase: "Succeeded", message: "successfully synced (all tasks run)", startedAt: live.status.operationState.startedAt, finishedAt: now },
      reconciledAt: now,
    }
    bump(live)
  })
}

/**
 * Flux handles a `reconcile.fluxcd.io/requestedAt` annotation it hasn't seen by
 * reconciling now, unless the object is suspended; a failing object stays failed.
 */
function reconcileFlux(cluster: string, obj: K8sObject) {
  const requested = obj.metadata.annotations?.["reconcile.fluxcd.io/requestedAt"]
  if (!requested || requested === obj.status?.lastHandledReconcileAt || obj.spec?.suspend) return
  schedule(1500, () => {
    const live = all(cluster, obj.kind, obj.metadata.namespace).find((o) => o.metadata.uid === obj.metadata.uid)
    if (!live) return
    const now = new Date().toISOString()
    const conditions = (live.status?.conditions ?? []).map((c: { type: string; status: string }) => (c.type === "Ready" && c.status === "True" ? { ...c, lastTransitionTime: now } : c))
    live.status = { ...live.status, lastHandledReconcileAt: requested, conditions }
    if (live.status.artifact) live.status.artifact = { ...live.status.artifact, lastUpdateTime: now }
    bump(live)
  })
}

function reconcile(cluster: string, obj: K8sObject) {
  switch (obj.kind) {
    case "Deployment":
      return reconcileDeployment(cluster, obj)
    case "StatefulSet":
      return reconcileStatefulSet(cluster, obj)
    case "Application":
      return reconcileApplication(obj)
  }
  if (parseApiVersion(obj.apiVersion).group.endsWith(".toolkit.fluxcd.io")) reconcileFlux(cluster, obj)
}

function onCreate(cluster: string, obj: K8sObject) {
  const ctx = ctxFor(cluster)
  switch (obj.kind) {
    case "Namespace":
      obj.status = { phase: "Active" }
      return
    case "Pod":
      obj.spec.nodeName ??= ctx.r.pick(ctx.nodes)
      setPodState(ctx.r, obj, "ContainerCreating")
      schedule(2500, () => setPodState(ctx.r, obj, "Running"))
      return
    case "PersistentVolumeClaim":
      obj.status = { phase: "Pending" }
      schedule(2500, () => {
        obj.status = { phase: "Bound", accessModes: obj.spec.accessModes, capacity: { storage: obj.spec.resources?.requests?.storage } }
        obj.spec.volumeName = `pvc-${uid(ctx.r)}`
      })
      return
    case "Application":
      obj.status = { sync: { status: "OutOfSync" }, health: { status: "Missing" } }
      schedule(3000, () => {
        obj.status = { sync: { status: "Synced", revision: ctx.r.hash(40) }, health: { status: "Healthy" }, operationState: { phase: "Succeeded", message: "successfully synced (all tasks run)", finishedAt: new Date().toISOString() }, reconciledAt: new Date().toISOString() }
      })
      return
    case "Service":
      obj.spec.clusterIP ??= `10.96.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`
      obj.spec.type ??= "ClusterIP"
      return
  }
  reconcile(cluster, obj)
}

function cascadeDelete(cluster: string, obj: K8sObject) {
  drop(cluster, obj)
  const dependents = all(cluster).filter((o) => o.metadata.ownerReferences?.some((r) => r.uid === obj.metadata.uid))
  for (const d of dependents) cascadeDelete(cluster, d)
  if (obj.kind === "Namespace") for (const o of all(cluster, undefined, obj.metadata.name)) drop(cluster, o)
  if (obj.kind === "Pod") {
    const owner = obj.metadata.ownerReferences?.[0]
    if (owner?.kind === "ReplicaSet") {
      const rs = all(cluster, "ReplicaSet", obj.metadata.namespace).find((r) => r.metadata.uid === owner.uid)
      const deploy = rs && all(cluster, "Deployment", obj.metadata.namespace).find((d) => d.metadata.uid === rs.metadata.ownerReferences?.[0]?.uid)
      if (deploy) reconcileDeployment(cluster, deploy)
    } else if (owner?.kind === "StatefulSet") {
      const sts = all(cluster, "StatefulSet", obj.metadata.namespace).find((s) => s.metadata.uid === owner.uid)
      if (sts) reconcileStatefulSet(cluster, sts)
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
  if (t.group === IDP_GROUP && obj.kind === "Theme") {
    const errs = validateTheme(obj.spec)
    if (errs.length) throw new ApiError(422, "Invalid", `Theme "${name}" is invalid: ${errs.join(", ")}`)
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

const INTERNAL = "fake.kubernetic.io/"

/** Clones an object for the client, hiding the fake backend's bookkeeping annotations. */
function tagged<T extends K8sObject>(cluster: string, obj: T): ClusterObject<T> {
  const out = { ...structuredClone(obj), $cluster: cluster }
  const a = out.metadata.annotations
  if (a) for (const k of Object.keys(a)) if (k.startsWith(INTERNAL)) delete a[k]
  return out
}

/** Carries bookkeeping annotations over from the stored object, since clients never see them. */
function keepInternal(current: K8sObject, next: K8sObject) {
  for (const [k, v] of Object.entries(current.metadata.annotations ?? {})) {
    if (k.startsWith(INTERNAL)) next.metadata.annotations = { ...next.metadata.annotations, [k]: v }
  }
}

function stripClientFields(obj: K8sObject): K8sObject {
  const { $cluster: _drop, ...rest } = obj as ClusterObject
  void _drop
  return structuredClone(rest)
}

async function respond<T>(fn: () => T): Promise<T> {
  if (config.latency === Infinity) return new Promise<T>(() => {})
  await new Promise((r) => setTimeout(r, config.latency * (0.6 + Math.random() * 0.8)))
  if (config.fail) throw new ApiError(config.fail.status, "InternalError", config.fail.message)
  tick()
  return fn()
}

function registeredClusters(): string[] {
  return all(HUB_CLUSTER, "Cluster").map((c) => c.metadata.name)
}

function findObject(ref: ObjectRef): { t: ResourceType; obj: K8sObject } {
  const t = typeOf(ref.cluster, ref.group, ref.resource)
  const obj = store(ref.cluster).get(keyOf(t.group, t.resource, t.namespaced ? ref.namespace : undefined, ref.name))
  if (!obj) throw new ApiError(404, "NotFound", `${t.group ? `${t.resource}.${t.group}` : t.resource} "${ref.name}" not found${ref.namespace ? ` in namespace "${ref.namespace}"` : ""} in cluster ${ref.cluster}`)
  return { t, obj }
}

// ------------------------------------------------------------------ API

export const fakeServer = {
  personas: () => PERSONAS,

  whoami: () =>
    respond(() => ({ user: currentUser, access: access() })),

  discovery: (cluster: string) =>
    respond(() => {
      store(cluster)
      return typesFor(cluster)
    }),

  list: (q: ListQuery) =>
    respond<ListResult>(() => {
      const a = access()
      const fanOut = q.cluster.includes("*")
      const clusters = fanOut ? registeredClusters().filter((c) => glob(q.cluster, c)) : [q.cluster]
      const items: ClusterObject[] = []
      const errors: ClusterError[] = []
      for (const cluster of clusters) {
        try {
          const s = store(cluster)
          const t = typeOf(cluster, q.group, q.resource)
          authorize(a, "list", cluster, t, t.namespaced ? q.namespace || undefined : undefined)
          for (const obj of s.values()) {
            const { group } = parseApiVersion(obj.apiVersion)
            if (group !== t.group || obj.kind !== t.kind) continue
            if (q.namespace && t.namespaced && obj.metadata.namespace !== q.namespace) continue
            if (!matchesLabelSelector(obj.metadata.labels, q.labelSelector)) continue
            if (!can(a, "get", { cluster, group: t.group, resource: t.resource, namespace: obj.metadata.namespace, namespaced: t.namespaced })) continue
            items.push(tagged(cluster, obj))
          }
        } catch (err) {
          if (!fanOut) throw err
          const e = err as ApiError
          // A fan-out skips clusters the user can't see or that don't serve the type.
          if (e.status === 403 || e.status === 404) continue
          errors.push({ cluster, status: e.status, message: e.message })
        }
      }
      items.sort((x, y) => (x.metadata.namespace ?? "").localeCompare(y.metadata.namespace ?? "") || x.metadata.name.localeCompare(y.metadata.name))
      return { items, errors }
    }),

  get: (ref: ObjectRef) =>
    respond(() => {
      const { t, obj } = findObject(ref)
      authorize(access(), "get", ref.cluster, t, ref.namespace)
      return tagged(ref.cluster, obj)
    }),

  create: (cluster: string, input: K8sObject) =>
    respond(() => {
      store(cluster)
      const obj = stripClientFields(input)
      const t = typeOfKind(cluster, obj.apiVersion, obj.kind)
      if (t.namespaced) obj.metadata.namespace ||= "default"
      else delete obj.metadata.namespace
      authorize(access(), "create", cluster, t, obj.metadata.namespace)
      validate(t, obj)
      if (t.namespaced && obj.kind !== "Namespace" && !all(cluster, "Namespace").some((n) => n.metadata.name === obj.metadata.namespace)) {
        throw new ApiError(404, "NotFound", `namespaces "${obj.metadata.namespace}" not found in cluster ${cluster}`)
      }
      const key = keyOf(t.group, t.resource, obj.metadata.namespace, obj.metadata.name)
      if (store(cluster).has(key)) {
        throw new ApiError(409, "AlreadyExists", `${t.group ? `${t.resource}.${t.group}` : t.resource} "${obj.metadata.name}" already exists`)
      }
      const r = getDb().r
      obj.metadata = { ...obj.metadata, uid: uid(r), resourceVersion: String(r.int(10_000, 9_999_999)), generation: 1, creationTimestamp: new Date().toISOString() }
      obj.metadata.annotations = { ...obj.metadata.annotations, "idp.kubernetic.io/created-by": currentUser.email }
      put(cluster, obj)
      onCreate(cluster, obj)
      return tagged(cluster, obj)
    }),

  update: (cluster: string, input: K8sObject) =>
    respond(() => {
      const obj = stripClientFields(input)
      const t = typeOfKind(cluster, obj.apiVersion, obj.kind)
      const { obj: current } = findObject({ cluster, group: t.group, version: t.version, resource: t.resource, namespace: obj.metadata.namespace, name: obj.metadata.name })
      authorize(access(), "update", cluster, t, obj.metadata.namespace)
      validate(t, obj)
      if (obj.metadata.resourceVersion && obj.metadata.resourceVersion !== current.metadata.resourceVersion) {
        throw new ApiError(409, "Conflict", `Operation cannot be fulfilled on ${t.resource} "${obj.metadata.name}": the object has been modified; please apply your changes to the latest version and try again`)
      }
      const imageChanged = JSON.stringify(current.spec?.template?.spec?.containers?.map((c: { image: string }) => c.image)) !== JSON.stringify(obj.spec?.template?.spec?.containers?.map((c: { image: string }) => c.image))
      const specChanged = JSON.stringify(current.spec) !== JSON.stringify(obj.spec)
      const next: K8sObject = {
        ...obj,
        metadata: { ...obj.metadata, uid: current.metadata.uid, creationTimestamp: current.metadata.creationTimestamp, resourceVersion: current.metadata.resourceVersion, generation: (current.metadata.generation ?? 1) + (specChanged ? 1 : 0) },
        status: current.status,
      }
      keepInternal(current, next)
      if (imageChanged && next.metadata.annotations) delete next.metadata.annotations["fake.kubernetic.io/fault"]
      bump(next)
      put(cluster, next)
      if (specChanged || obj.operation) reconcile(cluster, next)
      return tagged(cluster, next)
    }),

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
      const specChanged = JSON.stringify(current.spec) !== JSON.stringify(next.spec)
      if (specChanged) next.metadata.generation = (current.metadata.generation ?? 1) + 1
      bump(next)
      put(cluster, next)
      if (specChanged) reconcile(cluster, next)
      return tagged(cluster, next)
    })
  },

  patch: (ref: ObjectRef, patch: Record<string, unknown>) =>
    respond(() => {
      const { t, obj } = findObject(ref)
      authorize(access(), "patch", ref.cluster, t, ref.namespace)
      const next = mergePatch(structuredClone(obj), patch) as K8sObject
      next.metadata.uid = obj.metadata.uid
      next.metadata.name = obj.metadata.name
      validate(t, next)
      const imageChanged = JSON.stringify(obj.spec?.template?.spec?.containers?.map((c: { image: string }) => c.image)) !== JSON.stringify(next.spec?.template?.spec?.containers?.map((c: { image: string }) => c.image))
      if (imageChanged && next.metadata.annotations) delete next.metadata.annotations["fake.kubernetic.io/fault"]
      if (JSON.stringify(obj.spec) !== JSON.stringify(next.spec)) next.metadata.generation = (obj.metadata.generation ?? 1) + 1
      bump(next)
      put(ref.cluster, next)
      reconcile(ref.cluster, next)
      return tagged(ref.cluster, next)
    }),

  remove: (ref: ObjectRef) =>
    respond(() => {
      const { t, obj } = findObject(ref)
      authorize(access(), "delete", ref.cluster, t, ref.namespace)
      cascadeDelete(ref.cluster, obj)
      if (t.namespaced && obj.kind !== "Event") {
        put(ref.cluster, makeEvent(ctxFor(ref.cluster), obj, "Normal", "Deleted", `Deleted by ${currentUser.email} via Kubernetic IDP`, { ageMs: 0, source: "kubernetic-idp" }))
      }
    }),

  logs: (ref: ObjectRef, container: string) =>
    respond(() => {
      const { t, obj } = findObject(ref)
      authorize(access(), "get", ref.cluster, t, ref.namespace)
      return fakeLogs(obj, container)
    }),
}

