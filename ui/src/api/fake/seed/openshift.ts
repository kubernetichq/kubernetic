// OpenShift on ocp-eu, on AWS: the cluster is an API of its own there, its
// version, operators, machines and the nodes' own configuration, all objects.
// It is part way through an update, so the UI has something to show: a control
// plane node and a worker are being drained and restarted on the new release,
// one operator is degraded, a machine asks for an instance type its zone
// doesn't have, and a route wants a hostname another one already serves.

import { parseApiVersion } from "@/lib/k8s"
import type { K8sObject } from "../../types"
import { makeEndpointSlice, makeEvent, makeNode, makeService, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import type { ClusterSeed } from "./fleet"

const CONFIG_API = "config.openshift.io/v1"
const MACHINE_API = "machine.openshift.io/v1beta1"
const MCO_API = "machineconfiguration.openshift.io/v1"
const ROUTE_API = "route.openshift.io/v1"
export const MACHINE_NS = "openshift-machine-api"

const FROM = "4.20.6"
export const TO = "4.20.8"
const MACHINE_ANNOTATION = "machine.openshift.io/machine"
const MCO = "machineconfiguration.openshift.io"
const OS_IMAGE = { [FROM]: "Red Hat Enterprise Linux CoreOS 9.6.20251118-0 (Plow)", [TO]: "Red Hat Enterprise Linux CoreOS 9.6.20251209-0 (Plow)" }

const groupOf = (o: K8sObject) => parseApiVersion(o.apiVersion).group
export const isMachine = (o: K8sObject) => o.kind === "Machine" && groupOf(o) === "machine.openshift.io"
export const isMachineSet = (o: K8sObject) => o.kind === "MachineSet" && groupOf(o) === "machine.openshift.io"
export const isMachineConfigPool = (o: K8sObject) => o.kind === "MachineConfigPool" && groupOf(o) === MCO
export const isOpenShiftRoute = (o: K8sObject) => o.kind === "Route" && groupOf(o) === "route.openshift.io"

export const hasOpenShift = (c: ClusterSeed) => c.spec.provider === "openshift"
/** Where its router answers for whatever Route names no host of its own. */
const appsDomain = (cluster: string) => `apps.${cluster}.acme.io`

// ------------------------------------------------------------------ status

const cond = (type: string, status: boolean, since: string, reason = "", message = "") => ({ type, status: status ? "True" : "False", lastTransitionTime: since, ...(reason ? { reason } : {}), ...(message ? { message } : {}) })

/** Each condition keeps the time it last changed. */
function kept<T extends { type: string; status: string; lastTransitionTime: string }>(before: T[] | undefined, now: T[]): T[] {
  return now.map((c) => ({ ...c, lastTransitionTime: before?.find((b) => b.type === c.type && b.status === c.status)?.lastTransitionTime ?? c.lastTransitionTime }))
}

const isReady = (n: K8sObject) => n.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True")
const selected = (n: K8sObject, pool: K8sObject) => Object.entries(pool.spec.nodeSelector?.matchLabels ?? {}).every(([k, v]) => n.metadata.labels?.[k] === v)

/** What the machine config controller counts of a pool's nodes, and whether it is on its way to its new configuration. */
export function machineConfigPoolStatus(pool: K8sObject, nodes: K8sObject[], at: string) {
  const target = pool.spec.configuration.name
  const own = nodes.filter((n) => selected(n, pool))
  const note = (n: K8sObject, key: string) => n.metadata.annotations?.[`${MCO}/${key}`]
  const updated = own.filter((n) => note(n, "currentConfig") === target)
  const degraded = own.filter((n) => note(n, "state") === "Degraded")
  const available = (n: K8sObject) => isReady(n) && !n.spec?.unschedulable
  const done = updated.length === own.length
  const updating = done
    ? cond("Updating", false, at)
    : pool.spec.paused
      ? cond("Updating", false, at, "", `Pool is paused; will not update to ${target}`)
      : cond("Updating", true, at, "", `All nodes are updating to MachineConfig ${target}`)
  return {
    observedGeneration: pool.metadata.generation,
    // Where it is: the new one only once every node has it.
    configuration: { name: done ? target : (pool.status?.configuration?.name ?? target) },
    machineCount: own.length,
    updatedMachineCount: updated.length,
    readyMachineCount: updated.filter(available).length,
    unavailableMachineCount: own.filter((n) => !available(n)).length,
    degradedMachineCount: degraded.length,
    conditions: kept(pool.status?.conditions, [
      cond("RenderDegraded", false, at),
      cond("NodeDegraded", degraded.length > 0, at),
      cond("Degraded", degraded.length > 0, at),
      cond("Updated", done, at, "", done ? `All nodes are updated with MachineConfig ${target}` : ""),
      updating,
    ]),
  }
}

/** What a MachineSet counts of its machines: ready and available are those whose node is. */
export function machineSetStatus(set: K8sObject, machines: K8sObject[]) {
  const own = machinesOf(set, machines)
  const up = own.filter((m) => m.status?.phase === "Running").length
  return { observedGeneration: set.metadata.generation, replicas: own.length, fullyLabeledReplicas: own.length, ...(up ? { readyReplicas: up, availableReplicas: up } : {}) }
}

export const machinesOf = (set: K8sObject, machines: K8sObject[]) => machines.filter((m) => m.metadata.ownerReferences?.some((r) => r.uid === set.metadata.uid))

/** The router's answer: a hostname and path is the oldest Route's that asks for it, whatever its namespace. */
export function routeStatus(cluster: string, route: K8sObject, routes: K8sObject[], at: string) {
  const host = route.spec.host as string
  const age = (r: K8sObject) => Date.parse(r.metadata.creationTimestamp ?? "")
  const claimed = routes.find((r) => r !== route && r.metadata.uid !== route.metadata.uid && r.spec.host === host && (r.spec.path ?? "") === (route.spec.path ?? "") && age(r) < age(route))
  const admitted = claimed ? cond("Admitted", false, at, "HostAlreadyClaimed", `route ${claimed.metadata.name} already exposes ${host} and is older`) : cond("Admitted", true, at)
  return { ingress: [{ host, routerName: "default", routerCanonicalHostname: `router-default.${appsDomain(cluster)}`, wildcardPolicy: "None", conditions: kept(route.status?.ingress?.[0]?.conditions, [admitted]) }] }
}

/** What the API server fills in of a Route: a hostname under the router's domain, and a whole weight. */
export function defaultRoute(cluster: string, route: K8sObject) {
  route.spec ??= {}
  route.spec.host ??= `${route.metadata.name}-${route.metadata.namespace}.${appsDomain(cluster)}`
  route.spec.wildcardPolicy ??= "None"
  if (route.spec.to) route.spec.to = { kind: "Service", weight: 100, ...route.spec.to }
}

// ------------------------------------------------------------------ machines

/** A machine a MachineSet asks for, not started yet. */
export function makeMachine(ctx: BuildCtx, set: K8sObject, ageMs: number): K8sObject {
  const spec = set.spec.template.spec
  const value = spec.providerSpec.value
  return {
    apiVersion: MACHINE_API,
    kind: "Machine",
    metadata: meta(ctx, `${set.metadata.name}-${ctx.r.hash(5)}`, MACHINE_NS, ageMs, {
      generateName: `${set.metadata.name}-`,
      finalizers: ["machine.machine.openshift.io"],
      labels: {
        ...set.spec.template.metadata.labels,
        "machine.openshift.io/instance-type": value.instanceType,
        "machine.openshift.io/region": value.placement.region,
        "machine.openshift.io/zone": value.placement.availabilityZone,
      },
      ownerReferences: [ownerRef(set)],
    }),
    spec: { lifecycleHooks: {}, metadata: {}, providerSpec: spec.providerSpec },
    status: { phase: "Provisioning", lastUpdated: ago(ageMs), conditions: [cond("Drainable", true, ago(ageMs)), cond("Terminable", true, ago(ageMs))] },
  }
}

/** Its instance is up: started, on its way to join the cluster. */
export function provision(m: K8sObject, r: BuildCtx["r"], at: string) {
  m.spec.providerID = `aws:///${m.metadata.labels!["machine.openshift.io/zone"]}/i-0${r.hash(16)}`
  m.metadata.annotations = { ...m.metadata.annotations, "machine.openshift.io/instance-state": "running" }
  m.status = { ...m.status, phase: "Provisioned", lastUpdated: at, conditions: [...m.status.conditions.filter((c: { type: string }) => c.type !== "InstanceExists"), cond("InstanceExists", true, at)] }
}

/** The two know each other: the machine by its `nodeRef`, the node by an annotation. */
export function join(m: K8sObject, node: K8sObject, at: string) {
  node.metadata.annotations = { ...node.metadata.annotations, [MACHINE_ANNOTATION]: `${m.metadata.namespace}/${m.metadata.name}` }
  node.spec.providerID = m.spec.providerID
  m.status = { ...m.status, phase: "Running", lastUpdated: at, nodeRef: { kind: "Node", name: node.metadata.name, uid: node.metadata.uid }, addresses: node.status.addresses }
}

const ROLES = "node-role.kubernetes.io/"

/** The labels its roles give a node, and what the machine config daemon notes on it: the configuration it has and the one it is to have. */
function configure(node: K8sObject, role: "master" | "worker", current: string, desired: string, more: Record<string, string> = {}) {
  node.metadata.labels = { ...node.metadata.labels, [`${ROLES}${role}`]: "", ...(role === "master" ? { [`${ROLES}control-plane`]: "" } : {}), "node.openshift.io/os_id": "rhel" }
  node.metadata.annotations = { ...node.metadata.annotations, [`${MCO}/currentConfig`]: current, [`${MCO}/desiredConfig`]: desired, [`${MCO}/state`]: current === desired ? "Done" : "Working", ...more }
}

/** The node a new worker machine joins as, on the configuration its pool is going to. */
export function nodeOfMachine(ctx: BuildCtx, m: K8sObject, pool: K8sObject | undefined, version: string): K8sObject {
  const labels = m.metadata.labels!
  const node = makeNode(ctx, `ip-10-0-${ctx.r.int(0, 95)}-${ctx.r.int(2, 254)}.eu-central-1.compute.internal`, {
    pool: "worker",
    instanceType: labels["machine.openshift.io/instance-type"],
    cpu: 8,
    memoryGi: 32,
    zone: labels["machine.openshift.io/zone"],
    version,
    ready: true,
    ageMs: 0,
    os: OS_IMAGE[TO],
    runtime: "cri-o://1.33.5",
  })
  const config = pool?.spec.configuration.name ?? ""
  configure(node, "worker", config, config)
  return node
}

// ------------------------------------------------------------------ objects

/** The operators of a release, each with the namespace it works in. */
const OPERATORS: [string, string][] = [
  ["authentication", "openshift-authentication"], ["baremetal", MACHINE_NS], ["cloud-controller-manager", "openshift-cloud-controller-manager"],
  ["cloud-credential", "openshift-cloud-credential-operator"], ["cluster-autoscaler", MACHINE_NS], ["config-operator", "openshift-config-operator"],
  ["console", "openshift-console"], ["control-plane-machine-set", MACHINE_NS], ["csi-snapshot-controller", "openshift-cluster-storage-operator"],
  ["dns", "openshift-dns"], ["etcd", "openshift-etcd"], ["image-registry", "openshift-image-registry"], ["ingress", "openshift-ingress"],
  ["insights", "openshift-insights"], ["kube-apiserver", "openshift-kube-apiserver"], ["kube-controller-manager", "openshift-kube-controller-manager"],
  ["kube-scheduler", "openshift-kube-scheduler"], ["kube-storage-version-migrator", "openshift-kube-storage-version-migrator"],
  ["machine-api", MACHINE_NS], ["machine-approver", "openshift-cluster-machine-approver"], ["machine-config", "openshift-machine-config-operator"],
  ["marketplace", "openshift-marketplace"], ["monitoring", "openshift-monitoring"], ["network", "openshift-ovn-kubernetes"],
  ["node-tuning", "openshift-cluster-node-tuning-operator"], ["olm", "openshift-cluster-olm-operator"], ["openshift-apiserver", "openshift-apiserver"],
  ["openshift-controller-manager", "openshift-controller-manager"], ["openshift-samples", "openshift-cluster-samples-operator"],
  ["operator-lifecycle-manager", "openshift-operator-lifecycle-manager"], ["service-ca", "openshift-service-ca"], ["storage", "openshift-cluster-csi-drivers"],
]

const image = (r: BuildCtx["r"]) => `quay.io/openshift-release-dev/ocp-release@sha256:${r.hash(40)}${r.hash(24)}`

/** On its own random stream, after the nodes and the Services its Routes send to. */
export function openshiftObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasOpenShift(c)) return []
  const t: BuildCtx = { ...ctx, r: rng(`openshift:${c.name}`) }
  const out: K8sObject[] = []
  const installed = (c.ageDays - 1) * DAY
  const started = 71 * MIN

  // ---- the version, and the operators that carry it out
  const failing = "Cluster operator insights is degraded"
  const releases = [
    { state: "Partial", startedTime: ago(started), completionTime: null, version: TO, image: image(t.r), verified: true },
    { state: "Completed", startedTime: ago(24 * DAY + 2 * HOUR), completionTime: ago(24 * DAY + 41 * MIN), version: FROM, image: image(t.r), verified: true },
    { state: "Completed", startedTime: ago(79 * DAY), completionTime: ago(79 * DAY - 83 * MIN), version: "4.19.14", image: image(t.r), verified: true },
    { state: "Completed", startedTime: ago(installed), completionTime: ago(installed - 38 * MIN), version: "4.19.3", image: image(t.r), verified: false },
  ]
  const release = (version: string, digest: string) => ({ version, image: digest, channels: ["fast-4.20", "stable-4.20"], url: `https://access.redhat.com/errata/RHSA-2025:${t.r.int(20000, 23999)}` })
  const version: K8sObject = {
    apiVersion: CONFIG_API,
    kind: "ClusterVersion",
    metadata: meta(t, "version", undefined, installed, { generation: 6 }),
    spec: { channel: "stable-4.20", clusterID: "0c5f8a3e-52b7-4d1c-9e64-7a1b3c9d2f10", desiredUpdate: { architecture: "", force: false, image: releases[0].image, version: TO } },
    status: {
      observedGeneration: 6,
      desired: release(TO, releases[0].image),
      history: releases,
      availableUpdates: [release("4.20.10", image(t.r))],
      conditionalUpdates: [
        {
          release: release("4.20.9", image(t.r)),
          conditions: [{ type: "Recommended", status: "False", reason: "OVNGatewayRestart", message: "Egress traffic of pods on nodes with several gateways stops until the node restarts.", lastTransitionTime: ago(5 * DAY) }],
          risks: [{ name: "OVNGatewayRestart", message: "Egress traffic of pods on nodes with several gateways stops until the node restarts.", url: "https://issues.redhat.com/browse/OCPBUGS", matchingRules: [{ type: "Always" }] }],
        },
      ],
      capabilities: { enabledCapabilities: ["Console", "Ingress", "Insights", "MachineAPI", "marketplace"], knownCapabilities: ["Console", "Ingress", "Insights", "MachineAPI", "marketplace", "baremetal"] },
      conditions: [
        cond("Available", true, ago(installed - 38 * MIN), "", `Done applying ${FROM}`),
        cond("Failing", false, ago(started)),
        cond("Progressing", true, ago(started), "ClusterOperatorUpdating", `Working towards ${TO}: 868 of 955 done (90% complete), waiting on machine-config`),
        cond("RetrievedUpdates", true, ago(installed)),
        cond("ReleaseAccepted", true, ago(started), "PayloadLoaded", `Payload loaded version="${TO}" image="${releases[0].image}" architecture="amd64"`),
        cond("Upgradeable", false, ago(started), "UpdateInProgress", `An update is already in progress and the details are in the Progressing condition`),
      ],
    },
  }
  out.push(version)
  for (const [name, namespace] of OPERATORS) {
    const updating = name === "machine-config"
    const degraded = name === "insights"
    const at = updating ? FROM : TO
    const since = ago(t.r.int(2, 40) * MIN + 24 * MIN)
    const co: K8sObject = {
      apiVersion: CONFIG_API,
      kind: "ClusterOperator",
      metadata: meta(t, name, undefined, installed, { ownerReferences: [ownerRef(version)] }),
      spec: {},
      status: {
        conditions: [
          cond("Available", true, ago(installed - t.r.int(10, 30) * MIN), "AsExpected", updating ? `Cluster has deployed [{operator ${FROM}}]` : "All is well"),
          updating ? cond("Progressing", true, ago(26 * MIN), "", `Working towards ${TO}`) : cond("Progressing", false, since, "AsExpected", ""),
          degraded
            ? cond("Degraded", true, ago(13 * MIN), "UploadFailed", "Unable to report: unable to build request to connect to Insights server: Post \"https://console.redhat.com/api/ingress/v1/upload\": dial tcp: i/o timeout")
            : cond("Degraded", false, ago(installed - 30 * MIN), "AsExpected", ""),
          cond("Upgradeable", true, ago(installed - 30 * MIN), "AsExpected", ""),
        ],
        versions: [{ name: "operator", version: at }],
        relatedObjects: [{ group: "", name: namespace, resource: "namespaces" }, ...(updating ? [{ group: MCO, name: "", resource: "machineconfigpools" }] : [])],
        extension: null,
      },
    }
    out.push(co)
    if (degraded) out.push(makeEvent(t, co, "Warning", "OperatorStatusChanged", `Status for clusteroperator/insights changed: Degraded changed from False to True (${failing})`, { ageMs: 13 * MIN, source: "insights-operator" }))
  }

  // ---- the nodes, and the machines they are
  const nodes = objs.filter((o) => o.kind === "Node" && o.apiVersion === "v1")
  const zones = ["eu-central-1a", "eu-central-1b", "eu-central-1c"]
  const infra = "ocp-eu-x7k2p"
  const rendered = (role: string) => ({ from: `rendered-${role}-${t.r.hash(32)}`, to: `rendered-${role}-${t.r.hash(32)}` })
  const template = (role: "master" | "worker", name: string, zone: string, instanceType: string) => ({
    metadata: { labels: { "machine.openshift.io/cluster-api-cluster": infra, "machine.openshift.io/cluster-api-machine-role": role, "machine.openshift.io/cluster-api-machine-type": role, ...(role === "worker" ? { "machine.openshift.io/cluster-api-machineset": name } : {}) } },
    spec: {
      lifecycleHooks: {},
      metadata: {},
      providerSpec: {
        value: {
          apiVersion: MACHINE_API,
          kind: "AWSMachineProviderConfig",
          ami: { id: "ami-0f3c1b9d7a5e24680" },
          blockDevices: [{ ebs: { encrypted: true, volumeSize: 120, volumeType: "gp3" } }],
          credentialsSecret: { name: "aws-cloud-credentials" },
          iamInstanceProfile: { id: `${infra}-${role}-profile` },
          instanceType,
          placement: { availabilityZone: zone, region: "eu-central-1" },
          userDataSecret: { name: `${role}-user-data` },
        },
      },
    },
  })
  const pools: K8sObject[] = []
  for (const role of ["master", "worker"] as const) {
    const config = rendered(role)
    const own = nodes.filter((n) => n.metadata.labels?.["portal.kubernetic.com/pool"] === role)
    // One at a time: the first are done, the one after them is being drained, the rest wait.
    const done = role === "master" ? 2 : 1
    own.forEach((n, i) => {
      const labels = n.metadata.labels!
      labels["topology.kubernetes.io/zone"] = zones[i % zones.length]
      labels["topology.kubernetes.io/region"] = "eu-central-1"
      n.status.nodeInfo.osImage = OS_IMAGE[i < done ? TO : FROM]
      configure(n, role, i < done ? config.to : config.from, i <= done ? config.to : config.from)
      if (role === "master") n.spec.taints = [{ key: `${ROLES}master`, effect: "NoSchedule" }]
      if (i === done) {
        n.spec.unschedulable = true
        n.spec.taints = [...(n.spec.taints ?? []), { key: "node.kubernetes.io/unschedulable", effect: "NoSchedule", timeAdded: ago(4 * MIN) }]
        out.push(makeEvent(t, n, "Normal", "Cordon", "Cordoned node to apply update", { ageMs: 4 * MIN, source: "machineconfigcontroller-nodecontroller" }), makeEvent(t, n, "Normal", "Drain", "Draining node to update config.", { ageMs: 4 * MIN, source: "machineconfigcontroller-nodecontroller" }))
      }
    })
    const pool: K8sObject = {
      apiVersion: MCO_API,
      kind: "MachineConfigPool",
      metadata: meta(t, role, undefined, installed, { generation: 9, labels: { "machineconfiguration.openshift.io/mco-built-in": "", [`pools.operator.machineconfiguration.openshift.io/${role}`]: "" } }),
      spec: {
        configuration: { name: config.to },
        machineConfigSelector: { matchLabels: { "machineconfiguration.openshift.io/role": role } },
        nodeSelector: { matchLabels: { [`${ROLES}${role}`]: "" } },
        paused: false,
      },
      status: { configuration: { name: config.from } },
    }
    pool.status = machineConfigPoolStatus(pool, nodes, ago(26 * MIN))
    pools.push(pool)
    out.push(pool)
  }

  const workers = nodes.filter((n) => n.metadata.labels?.["portal.kubernetic.com/pool"] === "worker")
  const machineSet = (name: string, zone: string, instanceType: string, replicas: number, ageMs: number): K8sObject => ({
    apiVersion: MACHINE_API,
    kind: "MachineSet",
    metadata: meta(t, name, MACHINE_NS, ageMs, {
      labels: { "machine.openshift.io/cluster-api-cluster": infra },
      annotations: { "capacity.cluster-autoscaler.kubernetes.io/labels": "kubernetes.io/arch=amd64", "machine.openshift.io/vCPU": "8", "machine.openshift.io/memoryMb": "32768" },
    }),
    spec: { replicas, selector: { matchLabels: { "machine.openshift.io/cluster-api-cluster": infra, "machine.openshift.io/cluster-api-machineset": name } }, template: template("worker", name, zone, instanceType) },
  })
  const running = (m: K8sObject, node: K8sObject) => {
    provision(m, t.r, m.metadata.creationTimestamp!)
    join(m, node, m.metadata.creationTimestamp!)
  }
  zones.forEach((zone, i) => {
    const set = machineSet(`${infra}-worker-${zone}`, zone, "m6i.2xlarge", 1, installed)
    const m = makeMachine(t, set, installed)
    running(m, workers[i])
    set.status = machineSetStatus(set, [m])
    out.push(set, m)
  })
  // Its zone has no such instance: AWS refuses the request, and the machine is given up on.
  const gpu = machineSet(`${infra}-gpu-eu-central-1c`, "eu-central-1c", "g6.2xlarge", 1, 3 * HOUR)
  const refused = makeMachine(t, gpu, 3 * HOUR)
  const why = "error launching instance: Your requested instance type (g6.2xlarge) is not supported in your requested Availability Zone (eu-central-1c)."
  refused.status = { ...refused.status, phase: "Failed", errorReason: "InvalidConfiguration", errorMessage: why, conditions: [...refused.status.conditions, cond("InstanceExists", false, ago(3 * HOUR), "ErrorCheckingProvider", "Instance not found on provider")] }
  gpu.status = machineSetStatus(gpu, [refused])
  out.push(gpu, refused, makeEvent(t, refused, "Warning", "FailedCreate", why, { ageMs: 3 * HOUR, source: "aws-controller" }))
  // The control plane's are no MachineSet's.
  nodes
    .filter((n) => n.metadata.labels?.["portal.kubernetic.com/pool"] === "master")
    .forEach((n, i) => {
      const { metadata, spec } = template("master", "", zones[i % 3], "m6i.xlarge")
      const m: K8sObject = {
        apiVersion: MACHINE_API,
        kind: "Machine",
        metadata: meta(t, `${infra}-master-${i}`, MACHINE_NS, installed, {
          labels: { ...metadata.labels, "machine.openshift.io/instance-type": "m6i.xlarge", "machine.openshift.io/region": "eu-central-1", "machine.openshift.io/zone": zones[i % 3] },
        }),
        spec,
        status: { conditions: [cond("Drainable", true, ago(installed)), cond("Terminable", true, ago(installed))] },
      }
      running(m, n)
      out.push(m)
    })

  // The apps keep to the workers that take pods.
  const open = workers.filter((n) => !n.spec.unschedulable)
  objs
    .filter((o) => o.kind === "Pod" && !o.metadata.namespace?.startsWith("openshift-") && o.spec.nodeName)
    .forEach((p, i) => (p.spec.nodeName = open[i % open.length].metadata.name))

  // ---- the routes
  const service = (ns: string, name: string) => objs.find((o) => o.kind === "Service" && o.apiVersion === "v1" && o.metadata.namespace === ns && o.metadata.name === name)
  for (const [ns, name, port] of [["openshift-console", "console", "https"], ["openshift-authentication", "oauth-openshift", "https"], ["openshift-monitoring", "thanos-querier", "web"]]) {
    const s = service(ns, name)
    if (s) s.spec.ports = s.spec.ports.map((p: object) => ({ ...p, name: port }))
  }
  // A tenth of the API's requests go to the next release, each behind a Service of its own.
  const stable = service("storefront", "storefront-api")
  if (stable) {
    const canary = makeService(t, "storefront", "storefront-api-canary", 8080, { app: "storefront-api" }, 6 * DAY)
    stable.spec.selector = { app: "storefront-api", track: "stable" }
    canary.spec.selector = { app: "storefront-api", track: "canary" }
    out.push(canary, makeEndpointSlice(t, canary, objs.filter((o) => o.kind === "Pod" && o.metadata.namespace === "storefront" && o.metadata.labels?.track === "canary")))
  }
  const routes: K8sObject[] = []
  const route = (ns: string, name: string, ageMs: number, spec: Record<string, unknown>) => {
    const o: K8sObject = { apiVersion: ROUTE_API, kind: "Route", metadata: meta(t, name, ns, ageMs, { labels: { app: name } }), spec }
    defaultRoute(c.name, o)
    routes.push(o)
  }
  const edge = { termination: "edge", insecureEdgeTerminationPolicy: "Redirect" }
  route("openshift-console", "console", installed, { to: { name: "console" }, port: { targetPort: "https" }, tls: { termination: "reencrypt", insecureEdgeTerminationPolicy: "Redirect" } })
  route("openshift-authentication", "oauth-openshift", installed, { host: `oauth-openshift.${appsDomain(c.name)}`, to: { name: "oauth-openshift" }, port: { targetPort: 6443 }, tls: { termination: "passthrough", insecureEdgeTerminationPolicy: "Redirect" } })
  route("openshift-monitoring", "thanos-querier", installed, { path: "/api", to: { name: "thanos-querier" }, port: { targetPort: "web" }, tls: { termination: "reencrypt", insecureEdgeTerminationPolicy: "Redirect" } })
  route("storefront", "storefront", 80 * DAY, { host: "de.shop.acme.io", to: { name: "storefront-web" }, port: { targetPort: "http" }, tls: edge })
  route("storefront", "storefront-api", 80 * DAY, { host: "api.de.shop.acme.io", to: { name: "storefront-api", weight: 90 }, alternateBackends: [{ kind: "Service", name: "storefront-api-canary", weight: 10 }], port: { targetPort: "http" }, tls: edge })
  route("storefront", "storefront-relaunch", 2 * DAY, { host: "de.shop.acme.io", to: { name: "storefront-web" }, port: { targetPort: "http" }, tls: edge })
  for (const r of routes) r.status = routeStatus(c.name, r, routes, ago(Math.min(Date.now() - Date.parse(r.metadata.creationTimestamp!), 60 * DAY)))
  out.push(...routes)
  return out
}
