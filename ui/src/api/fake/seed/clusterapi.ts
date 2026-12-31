// Cluster API on the management cluster, with vSphere as its provider: two
// stores' clusters made from a ClusterClass, one of them paused for its shop's
// works, and an analytics cluster written out by hand, one of whose GPU
// machines finds no host to run on.
//
// Machines aren't made up: the small controller below keeps as many as each
// set asks for, replaces those that aren't as it says, and sums up what they
// are, and the fake server runs it again while anything is on its way.

import type { K8sObject } from "../../types"
import { meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng, uid } from "../rand"
import type { ClusterSeed } from "./fleet"

export const CAPI_NS = "capi-system"
export const CAPI_NAMESPACES = [CAPI_NS, "capi-kubeadm-bootstrap-system", "capi-kubeadm-control-plane-system", "capv-system"]
/** Where the workload clusters' objects are. */
export const CAPI_FLEET_NS = "workload-clusters"
const API = "cluster.x-k8s.io/v1beta2"
const CP_API = "controlplane.cluster.x-k8s.io/v1beta2"
const INFRA_GROUP = "infrastructure.cluster.x-k8s.io"
const INFRA_API = `${INFRA_GROUP}/v1beta1`
const CLUSTER = "cluster.x-k8s.io/cluster-name"
const DEPLOYMENT = "cluster.x-k8s.io/deployment-name"
const SET = "cluster.x-k8s.io/set-name"
const CONTROL_PLANE = "cluster.x-k8s.io/control-plane"
const OWNED = "topology.cluster.x-k8s.io/owned"
const TOPOLOGY_NAME = "topology.cluster.x-k8s.io/deployment-name"
/** The template whose machines ask for a GPU, of which one is left. */
const GPU_TEMPLATE = "analytics-gpu"
const GPUS = 1

export const hasClusterApi = (c: ClusterSeed) => c.namespaces.some((n) => n.name === CAPI_NS)
export const isClusterApi = (o: K8sObject) => /^(cluster|controlplane\.cluster)\.x-k8s\.io\//.test(o.apiVersion)

const ofKind = (objs: K8sObject[], kind: string, of?: K8sObject) =>
  objs.filter((o) => o.kind === kind && isClusterApi(o) && (!of || (o.metadata.namespace === of.metadata.namespace && o.metadata.labels?.[CLUSTER] === of.metadata.name)))
const owned = (objs: K8sObject[], owner: K8sObject) => objs.filter((o) => o.metadata.ownerReferences?.some((r) => r.uid === owner.metadata.uid))
const machinesOf = (objs: K8sObject[], owner: K8sObject) => owned(ofKind(objs, "Machine"), owner)
const running = (m: K8sObject) => m.status?.phase === "Running"
const born = (o: K8sObject) => Date.parse(o.metadata.creationTimestamp ?? "")
const ageOf = (o: K8sObject) => Math.max(0, Date.now() - born(o))
const infraRef = (kind: string, name: string) => ({ apiGroup: INFRA_GROUP, kind, name })

interface Cond { type: string; status: string; reason: string; message: string; lastTransitionTime: string }

/** Sets its conditions, each keeping when it last changed. */
function say(o: K8sObject, conds: [type: string, holds: boolean, reason: string, message?: string][], since = 0) {
  const was: Cond[] = o.status?.conditions ?? []
  const named = new Set(conds.map(([type]) => type))
  o.status = {
    ...o.status,
    observedGeneration: o.metadata.generation,
    conditions: [
      ...conds.map(([type, holds, reason, message = ""]) => {
        const status = holds ? "True" : "False"
        const old = was.find((c) => c.type === type)
        return { type, status, reason, message, lastTransitionTime: old?.status === status ? old.lastTransitionTime : ago(since) }
      }),
      ...was.filter((c) => !named.has(c.type)),
    ],
  }
}

const paused = (o: K8sObject, on: boolean) => say(o, [["Paused", on, on ? "Paused" : "NotPaused", on ? "Cluster spec.paused is set to true" : ""]])

// ---------------------------------------------------------------- the webhooks

/** What its webhooks turn away. */
export function clusterApiDenial(o: K8sObject, objs: K8sObject[]): string | undefined {
  if (!isClusterApi(o)) return undefined
  if (o.kind === "KubeadmControlPlane" && Number(o.spec?.replicas) % 2 === 0) {
    return `KubeadmControlPlane.controlplane.cluster.x-k8s.io "${o.metadata.name}" is invalid: spec.replicas: Forbidden: cannot be an even number when etcd is stacked`
  }
  const topology = o.kind === "Cluster" ? o.spec?.topology : undefined
  if (!topology) return undefined
  const denied = (why: string) => `admission webhook "validation.cluster.cluster.x-k8s.io" denied the request: Cluster.cluster.x-k8s.io "${o.metadata.name}" is invalid: ${why}`
  const cls = ofKind(objs, "ClusterClass").find((c) => c.metadata.name === topology.classRef?.name && c.metadata.namespace === o.metadata.namespace)
  const classes: string[] = (cls?.spec.workers.machineDeployments ?? []).map((w: { class: string }) => w.class)
  const wrong = cls && (topology.workers?.machineDeployments ?? []).find((w: { class: string }) => !classes.includes(w.class))
  if (wrong) return denied(`spec.topology.workers.machineDeployments: Invalid value: "${wrong.class}": MachineDeploymentClass with name "${wrong.class}" does not exist in ClusterClass "${cls.metadata.name}"`)
  if (Number(topology.controlPlane?.replicas) % 2 === 0) return denied("spec.topology.controlPlane.replicas: Forbidden: cannot be an even number when etcd is stacked")
  return undefined
}

// ---------------------------------------------------------------- the controllers

interface Step {
  add: K8sObject[]
  remove: K8sObject[]
  /** Something is on its way: run it again. */
  busy: boolean
}

function machine(ctx: BuildCtx, cluster: K8sObject, owner: K8sObject, version: string, template: string, labels: Record<string, string>, ageMs: number): K8sObject[] {
  const name = `${owner.metadata.name}-${ctx.r.hash(5)}`
  const ns = cluster.metadata.namespace
  const m: K8sObject = {
    apiVersion: API,
    kind: "Machine",
    metadata: meta(ctx, name, ns, ageMs, { labels: { [CLUSTER]: cluster.metadata.name, ...labels }, ownerReferences: [ownerRef(owner)] }),
    spec: {
      clusterName: cluster.metadata.name,
      version,
      bootstrap: { configRef: { apiGroup: "bootstrap.cluster.x-k8s.io", kind: "KubeadmConfig", name }, dataSecretName: name },
      infrastructureRef: infraRef("VSphereMachine", name),
      deletion: { nodeDeletionTimeoutSeconds: 10 },
    },
    status: { phase: "Provisioning", initialization: { bootstrapDataSecretCreated: true } },
  }
  const vm: K8sObject = {
    apiVersion: INFRA_API,
    kind: "VSphereMachine",
    metadata: meta(ctx, name, ns, ageMs, { labels: { [CLUSTER]: cluster.metadata.name }, annotations: { "cluster.x-k8s.io/cloned-from-name": template }, ownerReferences: [ownerRef(m)] }),
    spec: { server: "vcenter.acme.io", datacenter: "berlin-1", template: `ubuntu-2404-kube-${version}`, numCPUs: 4, memoryMiB: 16384, diskGiB: 80 },
    status: { ready: false },
  }
  settleMachine(ctx, m, vm, "waiting")
  return [m, vm]
}

/** Where a machine has got to: cloning, running, or with no host that can take it. */
function settleMachine(ctx: BuildCtx, m: K8sObject, vm: K8sObject | undefined, state: "waiting" | "running" | "stuck") {
  const since = ageOf(m)
  if (state === "running") {
    const provider = `vsphere://${uid(ctx.r)}`
    const ip = `10.40.${ctx.r.int(1, 9)}.${ctx.r.int(10, 250)}`
    m.spec.providerID = provider
    m.status = {
      ...m.status,
      phase: "Running",
      nodeRef: { name: m.metadata.name },
      addresses: [{ type: "Hostname", address: m.metadata.name }, { type: "InternalIP", address: ip }],
      nodeInfo: { osImage: "Ubuntu 24.04.3 LTS", kubeletVersion: m.spec.version, containerRuntimeVersion: "containerd://2.1.4", architecture: "amd64" },
      ...(m.metadata.labels?.[CONTROL_PLANE] !== undefined ? { certificatesExpiryDate: new Date(born(m) + 365 * DAY).toISOString() } : {}),
    }
    if (vm) Object.assign(vm, { spec: { ...vm.spec, providerID: provider }, status: { ready: true, conditions: [{ type: "Ready", status: "True", reason: "Ready", message: "", lastTransitionTime: ago(since) }] } })
    say(m, [["Available", true, "Available"], ["Ready", true, "Ready"], ["UpToDate", true, "UpToDate"], ["BootstrapConfigReady", true, "Ready"], ["InfrastructureReady", true, "Ready"], ["NodeReady", true, "NodeReady"], ["Paused", false, "NotPaused"]], since)
    return
  }
  const why = state === "stuck" ? "VirtualMachineProvisioned: no host in cluster gpu-01 has a free device for the vGPU profile grid_l40s-24q" : "VirtualMachineProvisioned: Cloning"
  if (vm) vm.status = { ready: false, conditions: [{ type: "Ready", status: "False", reason: state === "stuck" ? "ProvisioningFailed" : "Cloning", message: why, lastTransitionTime: ago(since) }] }
  say(
    m,
    [
      ["Available", false, "NotReady"],
      ["Ready", false, "NotReady", `* InfrastructureReady:\n  * ${why}\n* NodeHealthy: Waiting for VSphereMachine to report spec.providerID`],
      ["UpToDate", true, "UpToDate"],
      ["BootstrapConfigReady", true, "Ready"],
      ["InfrastructureReady", false, "NotReady", `* ${why}`],
      ["Paused", false, "NotPaused"],
    ],
    since,
  )
}

/** What a set or a control plane says of its machines. */
function sumUp(o: K8sObject, machines: K8sObject[], upToDate: K8sObject[], since: number) {
  const want = Number(o.spec.replicas ?? 1)
  const up = machines.filter(running)
  const isSet = o.kind === "MachineSet"
  const waiting = machines.filter((m) => !running(m))
  const versions = [...new Set(machines.map((m) => String(m.spec.version)))].sort()
  o.status = {
    ...o.status,
    replicas: machines.length,
    readyReplicas: up.length,
    availableReplicas: up.length,
    upToDateReplicas: upToDate.length,
    versions: versions.map((version) => ({ version, replicas: machines.filter((m) => m.spec.version === version).length })),
    ...(o.kind === "MachineDeployment" ? { phase: machines.length < want ? "ScalingUp" : machines.length > want ? "ScalingDown" : "Running" } : {}),
  }
  say(
    o,
    [
      ...(isSet ? [] : ([
        up.length >= want
          ? ["Available", true, "Available"]
          : ["Available", false, "NotAvailable", `${up.length} available replicas, at least ${want} required (spec.strategy.rollout.maxUnavailable is 0, spec.replicas is ${want})`],
        ["RollingOut", upToDate.length < machines.length, upToDate.length < machines.length ? "RollingOut" : "NotRollingOut"],
      ] as [string, boolean, string, string?][])),
      waiting.length
        ? ["MachinesReady", false, "NotReady", waiting.map((m) => `* Machine ${m.metadata.name}:\n  ${conditionOf(m, "Ready")?.message.split("\n").join("\n  ")}`).join("\n")]
        : ["MachinesReady", true, "Ready"],
      ["ScalingUp", machines.length < want, machines.length < want ? "ScalingUp" : "NotScalingUp"],
      ["ScalingDown", machines.length > want && upToDate.length === machines.length, machines.length > want ? "ScalingDown" : "NotScalingDown"],
      ["Paused", false, "NotPaused"],
    ],
    since,
  )
}
const conditionOf = (o: K8sObject, type: string): Cond | undefined => o.status?.conditions?.find((c: Cond) => c.type === type)

/** Machines that aren't as `o` says: of another version, or older than a rollout asked for. */
const outdated = (o: K8sObject, version: string) => (m: K8sObject) =>
  m.spec.version !== version || (!!o.spec.rollout?.after && Date.parse(o.spec.rollout.after) <= Date.now() && born(m) < Date.parse(o.spec.rollout.after))

/** One pass over a workload cluster. `ageMs`: how long ago what it makes was made, for the seed. */
export function settleWorkloadCluster(ctx: BuildCtx, cluster: K8sObject, objs: K8sObject[], ageMs = 0): Step {
  const step: Step = { add: [], remove: [], busy: false }
  const ns = cluster.metadata.namespace
  const name = cluster.metadata.name
  const here = () => [...objs, ...step.add].filter((o) => !step.remove.includes(o))
  if (cluster.spec.paused) {
    for (const o of [cluster, ...ofKind(objs, "MachineDeployment", cluster), ...ofKind(objs, "MachineSet", cluster), ...ofKind(objs, "KubeadmControlPlane", cluster), ...ofKind(objs, "Machine", cluster), ...ofKind(objs, "MachineHealthCheck", cluster)]) paused(o, true)
    return step
  }
  cluster.metadata.labels = { ...cluster.metadata.labels, [CLUSTER]: name }

  // The topology controller: the objects its class says, as many machines as the Cluster says.
  const topology = cluster.spec.topology
  if (topology) {
    const cls = ofKind(objs, "ClusterClass").find((c) => c.metadata.name === topology.classRef?.name && c.metadata.namespace === ns)
    if (!cls) {
      cluster.status = { ...cluster.status, phase: "Pending" }
      say(cluster, [["Available", false, "NotAvailable", `* TopologyReconciled: ClusterClass ${ns}/${topology.classRef?.name} not found`], ["TopologyReconciled", false, "ReconcileFailed", `ClusterClass ${ns}/${topology.classRef?.name} not found`], ["Paused", false, "NotPaused"]])
      return step
    }
    const labels = { [CLUSTER]: name, [OWNED]: "" }
    if (!cluster.spec.controlPlaneRef) {
      const kcp = `${name}-${ctx.r.hash(5)}`
      const infra = `${name}-${ctx.r.hash(5)}`
      cluster.spec.controlPlaneRef = { apiGroup: "controlplane.cluster.x-k8s.io", kind: "KubeadmControlPlane", name: kcp }
      cluster.spec.infrastructureRef = infraRef("VSphereCluster", infra)
      step.add.push(controlPlane(ctx, cluster, kcp, Number(topology.controlPlane?.replicas ?? 1), topology.version, `${cls.metadata.name}-control-plane`, labels, ageMs), infraCluster(ctx, cluster, infra, ageMs))
    }
    const kcp = ofKind(here(), "KubeadmControlPlane", cluster)[0]
    if (kcp) Object.assign(kcp.spec, { replicas: Number(topology.controlPlane?.replicas ?? 1), version: topology.version })
    const wanted: { name: string; class: string; replicas?: number }[] = topology.workers?.machineDeployments ?? []
    const has = ofKind(objs, "MachineDeployment", cluster)
    for (const w of wanted) {
      const md = has.find((d) => d.metadata.labels?.[TOPOLOGY_NAME] === w.name)
      if (md) {
        md.spec.replicas = Number(w.replicas ?? 1)
        md.spec.template.spec.version = topology.version
      } else step.add.push(deployment(ctx, cluster, `${name}-${w.name}-${ctx.r.hash(5)}`, Number(w.replicas ?? 1), topology.version, `${cls.metadata.name}-${w.class}`, { ...labels, [TOPOLOGY_NAME]: w.name }, ageMs))
    }
    for (const md of has) {
      if (wanted.some((w) => w.name === md.metadata.labels?.[TOPOLOGY_NAME])) continue
      for (const set of owned(objs, md)) step.remove.push(set, ...machinesOf(objs, set).flatMap((m) => [m, ...owned(objs, m)]))
      step.remove.push(md)
    }
    say(cluster, [["TopologyReconciled", true, "ReconcileSucceeded"]], ageMs)
  }

  // The provider: a machine that was on its way last time is there now, but for the GPU ones past the last GPU.
  const gpuOf = (m: K8sObject) => owned(here(), m)[0]?.metadata.annotations?.["cluster.x-k8s.io/cloned-from-name"] === GPU_TEMPLATE
  for (const m of ofKind(objs, "Machine", cluster).filter((x) => !running(x))) {
    const vm = owned(objs, m)[0]
    const stuck = gpuOf(m) && ofKind(objs, "Machine", cluster).filter((x) => running(x) && gpuOf(x)).length >= GPUS
    settleMachine(ctx, m, vm, stuck ? "stuck" : "running")
  }
  const drop = (m: K8sObject) => step.remove.push(m, ...owned(here(), m))

  // The control plane: one at a time, a new one before an old one goes.
  const kcp = ofKind(here(), "KubeadmControlPlane", cluster)[0]
  if (kcp) {
    const want = Number(kcp.spec.replicas ?? 1)
    const old = outdated(kcp, kcp.spec.version)
    const mine = () => machinesOf(here(), kcp)
    const make = () => step.add.push(...machine(ctx, cluster, kcp, kcp.spec.version, kcp.spec.machineTemplate.spec.infrastructureRef.name, { [CONTROL_PLANE]: "", "cluster.x-k8s.io/control-plane-name": kcp.metadata.name }, ageMs))
    if (ageMs) while (mine().length < want) make()
    else if (mine().every(running)) {
      if (mine().length > want) drop(mine().find(old) ?? mine()[0])
      else if (mine().length < want || mine().some(old)) make()
    }
    sumUp(kcp, mine(), mine().filter((m) => !old(m)), ageMs)
    const up = mine().some(running)
    say(kcp, [["Initialized", up || !!conditionOf(kcp, "Initialized")?.status.match("True"), up ? "Initialized" : "NotInitialized"], ["EtcdClusterHealthy", up, up ? "Healthy" : "NotHealthy"], ["ControlPlaneComponentsHealthy", up, up ? "Healthy" : "NotHealthy"], ["CertificatesAvailable", true, "Available"]], ageMs)
    Object.assign(kcp.status, { version: kcp.spec.version, selector: `${CLUSTER}=${name},${CONTROL_PLANE}` })
    step.busy ||= !mine().every(running) || mine().length !== want || mine().some(old)
  }

  // The workers: a set for each template a MachineDeployment has had, the last one's machines made before the others' go.
  for (const md of ofKind(here(), "MachineDeployment", cluster)) {
    const want = Number(md.spec.replicas ?? 1)
    const version = md.spec.template.spec.version
    const template = md.spec.template.spec.infrastructureRef.name
    const old = outdated(md, version)
    // A set is of its machines' age; one with none, of its own.
    const isOld = (s: K8sObject) => old({ ...s, spec: { version: s.spec.template.spec.version } })
    const sets = () => owned(ofKind(here(), "MachineSet"), md)
    let set = sets().find((s) => !isOld(s))
    if (!set) {
      set = machineSet(ctx, cluster, md, want, ageMs)
      step.add.push(set)
    }
    set.spec.replicas = want
    const mine = (s: K8sObject) => machinesOf(here(), s)
    while (mine(set).length < want) step.add.push(...machine(ctx, cluster, set, version, template, { [DEPLOYMENT]: md.metadata.name, [SET]: set.metadata.name, ...pick(md.metadata.labels, [OWNED, TOPOLOGY_NAME]) }, ageMs))
    // Those not running go first.
    while (mine(set).length > want) drop(mine(set).find((m) => !running(m)) ?? mine(set)[mine(set).length - 1])
    for (const s of sets()) {
      if (s !== set && mine(set).every(running)) {
        s.spec.replicas = 0
        mine(s).forEach(drop)
      }
      for (const m of mine(s)) say(m, [["UpToDate", s === set, s === set ? "UpToDate" : "NotUpToDate"]], ageOf(m))
      sumUp(s, mine(s), s === set ? mine(s) : [], ageMs)
    }
    const all = sets().flatMap(mine)
    sumUp(md, all, mine(set), ageMs)
    md.status.selector = `${CLUSTER}=${name},${DEPLOYMENT}=${md.metadata.name}`
    step.busy ||= all.some((m) => !running(m) && !conditionOf(m, "Ready")?.message.includes("no host")) || all.length !== want
  }

  for (const mhc of ofKind(here(), "MachineHealthCheck", cluster)) {
    const labels = Object.entries((mhc.spec.selector?.matchLabels ?? {}) as Record<string, string>)
    const targets = ofKind(here(), "Machine", cluster).filter((m) => labels.every(([k, v]) => m.metadata.labels?.[k] === v))
    mhc.status = { ...mhc.status, expectedMachines: targets.length, currentHealthy: targets.filter(running).length, remediationsAllowed: targets.length, targets: targets.map((m) => m.metadata.name) }
    say(mhc, [["RemediationAllowed", true, "RemediationAllowed"], ["Paused", false, "NotPaused"]], ageMs)
  }

  // And the cluster, of all of it.
  const mds = ofKind(here(), "MachineDeployment", cluster)
  const total = (os: K8sObject[]) => {
    const n = (f: string) => os.reduce((a, o) => a + Number(o.status[f] ?? 0), 0)
    const versions = [...new Set(os.flatMap((o) => (o.status.versions ?? []).map((v: { version: string }) => v.version)))].sort()
    return { desiredReplicas: os.reduce((a, o) => a + Number(o.spec.replicas ?? 1), 0), replicas: n("replicas"), readyReplicas: n("readyReplicas"), availableReplicas: n("availableReplicas"), upToDateReplicas: n("upToDateReplicas"), versions: versions.map((version) => ({ version })) }
  }
  const up = !!kcp && conditionOf(kcp, "Initialized")?.status === "True"
  const cpOk = !!kcp && kcp.status.availableReplicas > 0
  const short = mds.filter((d) => conditionOf(d, "Available")?.status !== "True")
  const shortOf = short.map((d) => `* MachineDeployment ${d.metadata.name}: ${conditionOf(d, "Available")?.message}`).join("\n")
  const rolling = [...(kcp ? [kcp] : []), ...mds].some((o) => conditionOf(o, "RollingOut")?.status === "True")
  cluster.spec.controlPlaneEndpoint ??= { host: `10.40.0.${ctx.r.int(10, 250)}`, port: 6443 }
  cluster.status = { ...cluster.status, phase: "Provisioned", controlPlane: total(kcp ? [kcp] : []), workers: total(mds), initialization: { infrastructureProvisioned: true, controlPlaneInitialized: up } }
  const available = cpOk && !short.length
  say(
    cluster,
    [
      ["Available", available, available ? "Available" : "NotAvailable", available ? "" : [...(cpOk ? [] : ["* ControlPlaneAvailable: Waiting for its first machine"]), ...(shortOf ? [`* WorkersAvailable:\n  ${shortOf.split("\n").join("\n  ")}`] : [])].join("\n")],
      ["RemoteConnectionProbe", up, up ? "ProbeSucceeded" : "ProbeFailed", up ? "" : "Remote connection not established yet"],
      ["InfrastructureReady", true, "Ready"],
      ["ControlPlaneInitialized", up, up ? "Initialized" : "NotInitialized"],
      ["ControlPlaneAvailable", cpOk, cpOk ? "Available" : "NotAvailable"],
      ["WorkersAvailable", !short.length, short.length ? "NotAvailable" : "Available", shortOf],
      ["RollingOut", rolling, rolling ? "RollingOut" : "NotRollingOut"],
      ["Paused", false, "NotPaused"],
    ],
    ageMs,
  )
  return step
}

const pick = (from: Record<string, string> | undefined, keys: string[]) => Object.fromEntries(Object.entries(from ?? {}).filter(([k]) => keys.includes(k)))
const ROLLOUT = { strategy: { type: "RollingUpdate", rollingUpdate: { maxSurge: 1, maxUnavailable: 0 } } }

function infraCluster(ctx: BuildCtx, cluster: K8sObject, name: string, ageMs: number): K8sObject {
  return {
    apiVersion: INFRA_API,
    kind: "VSphereCluster",
    metadata: meta(ctx, name, cluster.metadata.namespace, ageMs, { labels: { [CLUSTER]: cluster.metadata.name }, ownerReferences: [ownerRef(cluster)] }),
    spec: { server: "vcenter.acme.io", identityRef: { kind: "VSphereClusterIdentity", name: "berlin" } },
    status: { ready: true, conditions: [{ type: "Ready", status: "True", reason: "Ready", message: "", lastTransitionTime: ago(ageMs) }] },
  }
}

function controlPlane(ctx: BuildCtx, cluster: K8sObject, name: string, replicas: number, version: string, template: string, labels: Record<string, string>, ageMs: number): K8sObject {
  return {
    apiVersion: CP_API,
    kind: "KubeadmControlPlane",
    metadata: meta(ctx, name, cluster.metadata.namespace, ageMs, { labels, ownerReferences: [ownerRef(cluster)] }),
    spec: { replicas, version, machineTemplate: { spec: { infrastructureRef: infraRef("VSphereMachineTemplate", template) } }, rollout: { strategy: { type: "RollingUpdate", rollingUpdate: { maxSurge: 1 } } } },
    status: {},
  }
}

function deployment(ctx: BuildCtx, cluster: K8sObject, name: string, replicas: number, version: string, template: string, labels: Record<string, string>, ageMs: number): K8sObject {
  const matchLabels = { [CLUSTER]: cluster.metadata.name, [DEPLOYMENT]: name }
  return {
    apiVersion: API,
    kind: "MachineDeployment",
    metadata: meta(ctx, name, cluster.metadata.namespace, ageMs, { labels, ownerReferences: [ownerRef(cluster)] }),
    spec: {
      clusterName: cluster.metadata.name,
      replicas,
      rollout: ROLLOUT,
      selector: { matchLabels },
      template: {
        metadata: { labels: matchLabels },
        spec: { clusterName: cluster.metadata.name, version, bootstrap: { configRef: { apiGroup: "bootstrap.cluster.x-k8s.io", kind: "KubeadmConfigTemplate", name: template } }, infrastructureRef: infraRef("VSphereMachineTemplate", template) },
      },
    },
    status: {},
  }
}

function machineSet(ctx: BuildCtx, cluster: K8sObject, md: K8sObject, replicas: number, ageMs: number): K8sObject {
  const name = `${md.metadata.name}-${ctx.r.hash(5)}`
  const labels = { [CLUSTER]: cluster.metadata.name, [DEPLOYMENT]: md.metadata.name }
  return {
    apiVersion: API,
    kind: "MachineSet",
    metadata: meta(ctx, name, md.metadata.namespace, ageMs, { labels, ownerReferences: [ownerRef(md)] }),
    spec: { clusterName: cluster.metadata.name, replicas, selector: { matchLabels: { ...labels, [SET]: name } }, template: structuredClone(md.spec.template) },
    status: {},
  }
}

// ---------------------------------------------------------------- the seed

export function clusterApiObjects(c: ClusterSeed, shared: BuildCtx): K8sObject[] {
  if (!hasClusterApi(c)) return []
  // On its own random stream, so the draws it takes don't reshuffle the cluster.
  const ctx = { ...shared, r: rng(`${c.name}/cluster-api`) }
  const out: K8sObject[] = []
  const obj = (apiVersion: string, kind: string, name: string, ageMs: number, spec: Record<string, unknown>, extra = {}): K8sObject => {
    const o: K8sObject = { apiVersion, kind, metadata: meta(ctx, name, CAPI_FLEET_NS, ageMs, extra), spec }
    out.push(o)
    return o
  }
  const template = (name: string, numCPUs: number, memoryMiB: number, more = {}) =>
    obj(INFRA_API, "VSphereMachineTemplate", name, 120 * DAY, { template: { spec: { server: "vcenter.acme.io", datacenter: "berlin-1", numCPUs, memoryMiB, diskGiB: 80, ...more } } })
  template("store-control-plane", 2, 8192)
  template("store-till", 4, 8192)
  template("analytics-control-plane", 4, 16384)
  template("analytics-general", 8, 65536)
  template(GPU_TEMPLATE, 16, 131072, { pciDevices: [{ vGPUProfile: "grid_l40s-24q" }] })

  const templateRef = (kind: string, name: string, apiVersion = INFRA_API) => ({ templateRef: { apiVersion, kind, name } })
  const store = obj(API, "ClusterClass", "store", 120 * DAY, {
    infrastructure: templateRef("VSphereClusterTemplate", "store"),
    controlPlane: { ...templateRef("KubeadmControlPlaneTemplate", "store", CP_API), machineInfrastructure: templateRef("VSphereMachineTemplate", "store-control-plane") },
    workers: { machineDeployments: [{ class: "till", bootstrap: templateRef("KubeadmConfigTemplate", "store-till", "bootstrap.cluster.x-k8s.io/v1beta2"), infrastructure: templateRef("VSphereMachineTemplate", "store-till") }] },
    variables: [{ name: "datastore", required: false, schema: { openAPIV3Schema: { type: "string", default: "shared-ssd" } } }],
  })
  say(store, [["RefVersionsUpToDate", true, "RefVersionsUpToDate"], ["VariablesReady", true, "VariablesReady"], ["Paused", false, "NotPaused"]], 120 * DAY)

  const network = (pods: string) => ({ pods: { cidrBlocks: [pods] }, services: { cidrBlocks: ["10.128.0.0/12"] } })
  const fromClass = (name: string, version: string, ageMs: number, tills: number, pods: string) =>
    obj(API, "Cluster", name, ageMs, { clusterNetwork: network(pods), topology: { classRef: { name: "store" }, version, controlPlane: { replicas: 1 }, workers: { machineDeployments: [{ name: "tills", class: "till", replicas: tills }] } } })
  const berlin = fromClass("store-berlin", "v1.34.3", 80 * DAY, 2, "10.244.0.0/16")
  const lyon = fromClass("store-lyon", "v1.33.7", 64 * DAY, 2, "10.245.0.0/16")

  const analytics = obj(API, "Cluster", "analytics", 41 * DAY, {
    clusterNetwork: network("10.246.0.0/16"),
    controlPlaneRef: { apiGroup: "controlplane.cluster.x-k8s.io", kind: "KubeadmControlPlane", name: "analytics-control-plane" },
    infrastructureRef: infraRef("VSphereCluster", "analytics"),
  })
  out.push(infraCluster(ctx, analytics, "analytics", 41 * DAY))
  out.push(controlPlane(ctx, analytics, "analytics-control-plane", 3, "v1.34.3", "analytics-control-plane", { [CLUSTER]: "analytics" }, 41 * DAY))
  out.push(deployment(ctx, analytics, "analytics-general", 3, "v1.34.3", "analytics-general", { [CLUSTER]: "analytics" }, 41 * DAY))
  out.push(deployment(ctx, analytics, "analytics-gpu", 2, "v1.34.3", GPU_TEMPLATE, { [CLUSTER]: "analytics" }, 9 * DAY))
  obj(API, "MachineHealthCheck", "analytics-general", 41 * DAY, {
    clusterName: "analytics",
    selector: { matchLabels: { [DEPLOYMENT]: "analytics-general" } },
    checks: { nodeStartupTimeoutSeconds: 600, unhealthyNodeConditions: [{ type: "Ready", status: "False", timeoutSeconds: 300 }, { type: "Ready", status: "Unknown", timeoutSeconds: 300 }] },
  }, { labels: { [CLUSTER]: "analytics" }, ownerReferences: [ownerRef(analytics)] })

  for (const [cluster, age] of [[berlin, 20 * DAY], [lyon, 30 * DAY], [analytics, 9 * DAY]] as const) {
    // Made, there, and summed up.
    for (let i = 0; i < 3; i++) {
      const { add, remove } = settleWorkloadCluster(ctx, cluster, out, age)
      out.push(...add)
      for (const o of remove) out.splice(out.indexOf(o), 1)
    }
  }
  // The second GPU machine was asked for this morning.
  const late = ofKind(out, "Machine", analytics).find((m) => !running(m))
  if (late) late.metadata.creationTimestamp = ago(5 * HOUR + 12 * MIN)
  lyon.spec.paused = true
  settleWorkloadCluster(ctx, lyon, out)
  return out
}
