// Karpenter on prod-us, the EKS cluster: it launches nodes for the pods that
// find no room, in the pool of the most weight that suits them. Two nodes are
// an EKS node group's, where Karpenter itself runs; the rest are its own. A
// few things are off so the UI has something to show: a spot node was
// launched for the storefront pod that waits and never joined, one node's
// image is out of date but it was asked to be left alone, and the GPU pool's
// node class finds no image to start.

import { parseApiVersion } from "@/lib/k8s"
import { quantityOf } from "@/lib/quantity"
import type { K8sObject } from "../../types"
import { makeEvent, meta, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

const API = "karpenter.sh/v1"
const AWS_API = "karpenter.k8s.aws/v1"
const ACCOUNT_TAG = "prod-us-east-1"
const AMI = { id: "ami-0b7e4f1c9d2a63581", name: "amazon-eks-node-al2023-x86_64-standard-1.32-v20261210" }
const OLD_AMI = "ami-04c1d7a90be25f386"

export const POOL_LABEL = "karpenter.sh/nodepool"
const CAPACITY_LABEL = "karpenter.sh/capacity-type"

const groupOf = (o: K8sObject) => parseApiVersion(o.apiVersion).group
export const isKarpenter = (o: K8sObject) => groupOf(o) === "karpenter.sh" || groupOf(o) === "karpenter.k8s.aws"
export const isNodePool = (o: K8sObject) => o.kind === "NodePool" && groupOf(o) === "karpenter.sh"
export const isNodeClaim = (o: K8sObject) => o.kind === "NodeClaim" && groupOf(o) === "karpenter.sh"
export const isNodeClass = (o: K8sObject) => o.kind === "EC2NodeClass" && groupOf(o) === "karpenter.k8s.aws"

export const hasKarpenter = (c: ClusterSeed) => c.namespaces.some((n) => n.workloads.some((w) => w.name === "karpenter"))

// ------------------------------------------------------------------ status

interface Found { type: string; status: string; reason: string; message?: string }

/**
 * Conditions as Karpenter writes them: each of `found`, then Ready, which
 * only counts those in `dependents` and names the ones that fail.
 */
function conditions(found: Found[], dependents: string[], at: string, generation = 1) {
  const row = (c: Found) => ({ message: "", observedGeneration: generation, lastTransitionTime: at, ...c })
  const of = (status: string) => found.filter((c) => dependents.includes(c.type) && c.status === status)
  const said = (cs: Found[]) => cs.map((c) => `${c.type}=${c.status}`).join(", ")
  const failing = of("False")
  const waiting = of("Unknown")
  const ready: Found = failing.length
    ? { type: "Ready", status: "False", reason: "UnhealthyDependents", message: said(failing) }
    : waiting.length
      ? { type: "Ready", status: "Unknown", reason: "ReconcilingDependents", message: said(waiting) }
      : { type: "Ready", status: "True", reason: "Ready" }
  return [...found.map(row), row(ready)]
}

const ok = (type: string): Found => ({ type, status: "True", reason: type })

const CLASS_DEPENDENTS = ["AMIsReady", "InstanceProfileReady", "SecurityGroupsReady", "SubnetsReady", "ValidationSucceeded"]

/** What Karpenter finds in the account for a class: here, everything but an image pinned by an id or a name it doesn't know. */
export function nodeClassStatus(o: K8sObject, at: string) {
  const spec = o.spec ?? {}
  const found = spec.amiSelectorTerms?.some((t: { alias?: string; id?: string; tags?: unknown }) => t.alias || t.id === AMI.id || t.tags)
  return {
    ...(found
      ? { amis: [{ ...AMI, requirements: [{ key: "kubernetes.io/arch", operator: "In", values: ["amd64"] }] }] }
      : {}),
    subnets: [
      { id: "subnet-0a1f3c5d7e9b20468", zone: "us-east-1a", zoneID: "use1-az4" },
      { id: "subnet-0b2e4d6f8a1c31579", zone: "us-east-1b", zoneID: "use1-az6" },
      { id: "subnet-0c3d5e7f9b2a42680", zone: "us-east-1c", zoneID: "use1-az1" },
    ],
    securityGroups: [{ id: "sg-0d4c6b8a0f1e53791", name: "eks-cluster-sg-prod-us-east-1" }],
    instanceProfile: spec.instanceProfile ?? `${ACCOUNT_TAG}_${rng(o.metadata.name).int(10 ** 9, 10 ** 10 - 1)}`,
    conditions: conditions(
      [
        found ? ok("AMIsReady") : { type: "AMIsReady", status: "False", reason: "AMINotFound", message: "AMISelector did not match any AMIs" },
        ok("SubnetsReady"),
        ok("SecurityGroupsReady"),
        ok("InstanceProfileReady"),
        // It is only tried once the rest is found.
        found ? ok("ValidationSucceeded") : { type: "ValidationSucceeded", status: "Unknown", reason: "DependenciesNotReady", message: "Waiting for dependencies to be ready" },
      ],
      CLASS_DEPENDENTS,
      at,
      o.metadata.generation,
    ),
  }
}

const isReady = (o: K8sObject | undefined) => o?.status?.conditions?.find((c: { type: string }) => c.type === "Ready")?.status === "True"

/** A pool's own: whether its class is ready, and what the nodes it launched add up to. */
export function nodePoolStatus(pool: K8sObject, claims: K8sObject[], classes: K8sObject[], at: string) {
  const nodeClass = classes.find((c) => c.metadata.name === pool.spec?.template?.spec?.nodeClassRef?.name)
  const own = claims.filter((c) => c.metadata.labels?.[POOL_LABEL] === pool.metadata.name)
  const sum = (key: string) => own.reduce((n, c) => n + (quantityOf(c.status?.capacity?.[key]) ?? 0), 0)
  const joined = own.some((c) => c.status?.nodeName)
  const classReady: Found = !nodeClass
    ? { type: "NodeClassReady", status: "False", reason: "NodeClassNotFound", message: "NodeClass not found on cluster" }
    : isReady(nodeClass)
      ? ok("NodeClassReady")
      : { type: "NodeClassReady", status: "False", reason: "UnhealthyDependents", message: nodeClass.status?.conditions?.find((c: { type: string }) => c.type === "Ready")?.message }
  return {
    nodes: own.length,
    resources: { cpu: String(sum("cpu")), memory: `${Math.round(sum("memory") / 2 ** 30)}Gi`, nodes: String(own.length), pods: String(sum("pods")) },
    conditions: conditions([ok("ValidationSucceeded"), classReady, ...(joined ? [ok("NodeRegistrationHealthy")] : [])], ["ValidationSucceeded", "NodeClassReady"], at, pool.metadata.generation),
  }
}

// ------------------------------------------------------------------ objects

/** On its own random stream, after the nodes, the pods on them and those that wait. Labels the nodes it made as its own. */
export function karpenterObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasKarpenter(c)) return []
  const t: BuildCtx = { ...ctx, r: rng(`karpenter:${c.name}`) }
  const age = 180 * DAY
  const discovery = { "karpenter.sh/discovery": c.name }
  const out: K8sObject[] = []

  const nodeClass = (name: string, amiSelectorTerms: object[], more: object = {}) => {
    const o: K8sObject = {
      apiVersion: AWS_API,
      kind: "EC2NodeClass",
      metadata: meta(t, name, undefined, age, { finalizers: ["karpenter.k8s.aws/termination"] }),
      spec: {
        role: `KarpenterNodeRole-${c.name}`,
        amiSelectorTerms,
        subnetSelectorTerms: [{ tags: discovery }],
        securityGroupSelectorTerms: [{ tags: discovery }],
        metadataOptions: { httpEndpoint: "enabled", httpProtocolIPv6: "disabled", httpPutResponseHopLimit: 1, httpTokens: "required" },
        tags: { team: "platform", environment: c.spec.environment },
        ...more,
      },
    }
    o.status = nodeClassStatus(o, ago(name === "gpu" ? 5 * HOUR : 9 * DAY))
    out.push(o)
    return o
  }
  const classes = [
    nodeClass("default", [{ alias: "al2023@latest" }], { blockDeviceMappings: [{ deviceName: "/dev/xvda", ebs: { volumeSize: "100Gi", volumeType: "gp3", encrypted: true, deleteOnTermination: true } }] }),
    nodeClass("gpu", [{ name: "acme-gpu-node-1.32-*", owner: "self" }], { amiFamily: "AL2023" }),
  ]

  const requirement = (key: string, ...values: string[]) => ({ key, operator: "In", values })
  const pool = (name: string, opts: { weight?: number; nodeClass: string; capacity: string[]; families: string[]; limits: object; disruption: object; labels?: Record<string, string>; taints?: object[] }): K8sObject => ({
    apiVersion: API,
    kind: "NodePool",
    metadata: meta(t, name, undefined, age, { annotations: { "karpenter.sh/nodepool-hash": String(t.r.int(10 ** 9, 10 ** 10 - 1)), "karpenter.sh/nodepool-hash-version": "v3" } }),
    spec: {
      ...(opts.weight ? { weight: opts.weight } : {}),
      limits: opts.limits,
      disruption: opts.disruption,
      template: {
        metadata: { labels: { team: "platform", ...opts.labels } },
        spec: {
          nodeClassRef: { group: "karpenter.k8s.aws", kind: "EC2NodeClass", name: opts.nodeClass },
          expireAfter: "1440h",
          ...(opts.taints ? { taints: opts.taints } : {}),
          requirements: [requirement("kubernetes.io/arch", "amd64"), requirement("kubernetes.io/os", "linux"), requirement(CAPACITY_LABEL, ...opts.capacity), requirement("karpenter.k8s.aws/instance-family", ...opts.families)],
        },
      },
    },
  })
  const general = pool("general", {
    weight: 10,
    nodeClass: "default",
    capacity: ["on-demand"],
    families: ["m6i", "m7i", "c7i"],
    limits: { cpu: "32", memory: "128Gi" },
    disruption: { consolidationPolicy: "WhenEmptyOrUnderutilized", consolidateAfter: "5m", budgets: [{ nodes: "10%" }, { nodes: "0", reasons: ["Drifted", "Underutilized"], schedule: "0 13 * * mon-fri", duration: "8h" }] },
  })
  const spot = pool("spot", {
    weight: 50,
    nodeClass: "default",
    capacity: ["spot"],
    families: ["m6i", "m6a", "m7i", "c6i", "c7i"],
    limits: { cpu: "64", memory: "256Gi" },
    disruption: { consolidationPolicy: "WhenEmptyOrUnderutilized", consolidateAfter: "1m", budgets: [{ nodes: "20%" }] },
    labels: { "acme.io/interruptible": "true" },
  })
  const gpu = pool("gpu", {
    nodeClass: "gpu",
    capacity: ["on-demand"],
    families: ["g6"],
    limits: { cpu: "48", "nvidia.com/gpu": "4" },
    disruption: { consolidationPolicy: "WhenEmpty", consolidateAfter: "10m", budgets: [{ nodes: "10%" }] },
    taints: [{ key: "nvidia.com/gpu", effect: "NoSchedule" }],
  })
  const pools = [general, spot, gpu]

  const claimOf = (p: K8sObject, ageMs: number, type: string, zone: string, imageID: string): K8sObject => ({
    apiVersion: API,
    kind: "NodeClaim",
    metadata: meta(t, `${p.metadata.name}-${t.r.hash(5)}`, undefined, ageMs, {
      generateName: `${p.metadata.name}-`,
      finalizers: ["karpenter.sh/termination"],
      labels: {
        [POOL_LABEL]: p.metadata.name,
        [CAPACITY_LABEL]: p.spec.template.spec.requirements.find((x: { key: string }) => x.key === CAPACITY_LABEL).values[0],
        "karpenter.k8s.aws/ec2nodeclass": p.spec.template.spec.nodeClassRef.name,
        "karpenter.k8s.aws/instance-family": type.split(".")[0],
        "kubernetes.io/arch": "amd64",
        "kubernetes.io/os": "linux",
        "node.kubernetes.io/instance-type": type,
        "topology.kubernetes.io/zone": zone,
        ...p.spec.template.metadata.labels,
      },
      ownerReferences: [{ apiVersion: API, kind: "NodePool", name: p.metadata.name, uid: p.metadata.uid! }],
    }),
    spec: { expireAfter: p.spec.template.spec.expireAfter, nodeClassRef: p.spec.template.spec.nodeClassRef, requirements: [...p.spec.template.spec.requirements, requirement("node.kubernetes.io/instance-type", type)], resources: { requests: { cpu: "5150m", memory: "11Gi", pods: "14" } } },
    status: {
      providerID: `aws:///${zone}/i-0${t.r.hash(16)}`,
      imageID,
      capacity: { cpu: "8", memory: "32Gi", pods: "58", "ephemeral-storage": "100Gi" },
      allocatable: { cpu: "7910m", memory: "29.4Gi", pods: "58", "ephemeral-storage": "89Gi" },
    },
  })

  const nodes = objs.filter((o) => o.kind === "Node" && o.apiVersion === "v1")
  const [system, own] = [nodes.slice(0, 2), nodes.slice(2)]
  for (const n of system) n.metadata.labels = { ...n.metadata.labels, "eks.amazonaws.com/nodegroup": "system", "eks.amazonaws.com/capacityType": "ON_DEMAND" }
  // It never runs on nodes of its own, which it could take down under itself.
  objs.filter((o) => o.kind === "Pod" && o.metadata.labels?.["app.kubernetes.io/name"] === "karpenter").forEach((p, i) => (p.spec.nodeName = system[i % system.length].metadata.name))

  own.forEach((n, i) => {
    const nodeAge = Date.now() - Date.parse(n.metadata.creationTimestamp!)
    const labels = n.metadata.labels!
    const drifted = i === 0
    const claim = claimOf(general, nodeAge + 40_000, labels["node.kubernetes.io/instance-type"], labels["topology.kubernetes.io/zone"], drifted ? OLD_AMI : AMI.id)
    claim.status = {
      ...claim.status,
      nodeName: n.metadata.name,
      lastPodEventTime: ago(t.r.int(5, 300) * MIN),
      conditions: [
        ...conditions([ok("Launched"), ok("Registered"), ok("Initialized")], ["Launched", "Registered", "Initialized"], ago(nodeAge)),
        ...(drifted ? [{ type: "Drifted", status: "True", reason: "AMIDrift", message: "AMIDrift", observedGeneration: 1, lastTransitionTime: ago(16 * HOUR) }] : []),
      ],
    }
    n.metadata.labels = { ...labels, ...claim.metadata.labels, "karpenter.sh/registered": "true", "karpenter.sh/initialized": "true" }
    n.metadata.ownerReferences = [{ apiVersion: API, kind: "NodeClaim", name: claim.metadata.name, uid: claim.metadata.uid! }]
    n.metadata.finalizers = ["karpenter.sh/termination"]
    n.spec.providerID = claim.status.providerID
    out.push(claim)
    if (drifted) {
      n.metadata.annotations = { ...n.metadata.annotations, "karpenter.sh/do-not-disrupt": "true" }
      const blocked = `Disruption is blocked through the "karpenter.sh/do-not-disrupt" annotation`
      out.push(makeEvent(t, n, "Normal", "DisruptionBlocked", blocked, { count: 58, ageMs: 4 * MIN, firstAgeMs: 16 * HOUR, source: "karpenter" }))
      out.push(makeEvent(t, claim, "Normal", "DisruptionBlocked", blocked, { count: 58, ageMs: 4 * MIN, firstAgeMs: 16 * HOUR, source: "karpenter" }))
    } else if (i === 1) {
      out.push(makeEvent(t, claim, "Normal", "Unconsolidatable", "Can't replace with a cheaper node", { count: 12, ageMs: 21 * MIN, firstAgeMs: 9 * HOUR, source: "karpenter" }))
    }
  })

  // Launched for the pod that waits, and its machine never joined: Karpenter gives it 15 minutes, then tries another.
  const stuckAge = 11 * MIN
  const stuck = claimOf(spot, stuckAge, "m6a.2xlarge", "us-east-1b", AMI.id)
  stuck.status = {
    ...stuck.status,
    conditions: conditions(
      [ok("Launched"), { type: "Registered", status: "Unknown", reason: "NodeNotFound", message: "Node not registered with cluster" }, { type: "Initialized", status: "Unknown", reason: "NodeNotFound", message: "Node not registered with cluster" }],
      ["Launched", "Registered", "Initialized"],
      ago(stuckAge - 5000),
    ),
  }
  out.push(stuck)
  // Those that wait for a volume are no business of its.
  for (const p of objs.filter((o) => o.kind === "Pod" && !o.spec.nodeName && ["storefront", "monitoring"].includes(o.metadata.namespace!))) {
    out.push(
      p.metadata.namespace === "storefront"
        ? makeEvent(t, p, "Normal", "Nominated", `Pod should schedule on: nodeclaim/${stuck.metadata.name}`, { count: 6, ageMs: MIN, firstAgeMs: stuckAge, source: "karpenter" })
        : makeEvent(t, p, "Warning", "FailedScheduling", `Failed to schedule pod, incompatible with nodepool "spot", no instance type has enough resources; incompatible with nodepool "general", no instance type has enough resources`, { count: 40, ageMs: 2 * MIN, firstAgeMs: 3 * HOUR, source: "karpenter" }),
    )
  }

  const claims = out.filter(isNodeClaim)
  for (const p of pools) p.status = nodePoolStatus(p, claims, classes, ago(p === gpu ? 5 * HOUR : 9 * DAY))
  out.push(...pools)
  const notReady = "Status condition transitioned, Type: Ready, Status: True -> False, Reason: UnhealthyDependents, Message:"
  out.push(makeEvent(t, classes[1], "Normal", "Ready", `${notReady} AMIsReady=False`, { ageMs: 5 * HOUR, source: "karpenter" }))
  out.push(makeEvent(t, gpu, "Normal", "Ready", `${notReady} NodeClassReady=False`, { ageMs: 5 * HOUR, source: "karpenter" }))
  return out
}

// ------------------------------------------------------------------ history

const DAY_S = 86400
/** Nodes a pool ran on top of those it has now, at `t` (seconds): the busy hours', gone since. None in the last hour. */
export function pastNodes(pool: string, t: number): number {
  if (pool === "gpu" || t > Date.now() / 1000 - 3600) return 0
  const block = Math.floor(t / 10_800)
  const busy = (t % DAY_S) / DAY_S > 0.55
  return rng(`karpenter/${pool}/${block}`).next() < (busy ? 0.7 : 0.2) ? 1 : 0
}

/** One of the controller's JSON lines, about one of its objects. */
export function karpenterLogLine(objects: K8sObject[], r: ReturnType<typeof rng>, at: string): string {
  const line = (level: string, message: string, more: object) => JSON.stringify({ level, time: at, logger: "controller", message, commit: "108290a", ...more })
  const o = objects.filter(isKarpenter).length ? r.pick(objects.filter(isKarpenter)) : undefined
  if (!o) return line("INFO", "Starting workers", { controller: "provisioner" })
  if (isNodeClaim(o)) {
    const about = { controller: "nodeclaim.lifecycle", controllerGroup: "karpenter.sh", controllerKind: "NodeClaim", NodeClaim: { name: o.metadata.name }, NodePool: { name: o.metadata.labels?.[POOL_LABEL] } }
    return line("INFO", o.status?.nodeName ? "initialized nodeclaim" : "launched nodeclaim", { ...about, "provider-id": o.status?.providerID, "instance-type": o.metadata.labels?.["node.kubernetes.io/instance-type"] })
  }
  if (isNodePool(o)) {
    if (!isReady(o)) return line("ERROR", "ignoring nodepool, not ready", { controller: "provisioner", NodePool: { name: o.metadata.name } })
    return line("INFO", "found provisionable pod(s)", { controller: "provisioner", NodePool: { name: o.metadata.name } })
  }
  const about = { controller: "nodeclass", controllerGroup: "karpenter.k8s.aws", controllerKind: "EC2NodeClass", EC2NodeClass: { name: o.metadata.name } }
  return isReady(o) ? line("INFO", "discovered amis", about) : line("ERROR", "Reconciler error", { ...about, error: "AMISelector did not match any AMIs" })
}
