// Operator Lifecycle Manager on ocp-eu, as every OpenShift has it: the
// operators added to the cluster, each asked for by a Subscription. A few
// things are off so the UI has something to show: an upgrade and a first
// install wait for someone to approve them, an operator can't watch every
// namespace as its OperatorGroup has it, a Subscription names a channel its
// package doesn't have, and a catalog's image can't be pulled.
//
// `installPlan` is its catalog operator in small: the fake server runs it once
// a plan is approved.

import { parseApiVersion } from "@/lib/k8s"
import { PACKAGES_GROUP } from "../../queryKeys"
import type { K8sObject } from "../../types"
import { makeDeploymentChain, makePod, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng, type Rng } from "../rand"
import type { ClusterSeed } from "./fleet"
import { hasOpenShift } from "./openshift"

const GROUP = "operators.coreos.com"
const API = `${GROUP}/v1alpha1`
const CATALOG_NS = "openshift-marketplace"
const OLM_NS = "openshift-operator-lifecycle-manager"
const COPIED = "olm.copiedFrom"

export const isOlm = (o: K8sObject) => parseApiVersion(o.apiVersion).group === GROUP
export const isCsv = (o: K8sObject) => isOlm(o) && o.kind === "ClusterServiceVersion"
/** One of the copies OLM makes of an operator's version in every namespace it watches. */
export const isCopiedCsv = (o: K8sObject) => isCsv(o) && !!o.metadata.labels?.[COPIED]
export const isInstallPlan = (o: K8sObject) => isOlm(o) && o.kind === "InstallPlan"
export const isOlmSubscription = (o: K8sObject) => isOlm(o) && o.kind === "Subscription"

interface Operator {
  /** Its package, and the Subscription's name. */
  name: string
  namespace: string
  displayName: string
  description: string
  channel: string
  /** What its versions are named after: `<csv>.v<version>`. */
  csv: string
  deployment: string
  owned?: { group: string; version: string; kind: string; plural: string; description: string }[]
  /** Watches every namespace, so its version is copied to each. */
  everywhere?: boolean
}

const OPERATORS: Operator[] = [
  { name: "web-terminal", namespace: "openshift-operators", displayName: "Web Terminal", description: "A terminal in the web console.", channel: "fast", csv: "web-terminal", deployment: "web-terminal-controller", everywhere: true },
  {
    name: "cluster-logging", namespace: "openshift-logging", displayName: "Red Hat OpenShift Logging", description: "Collects and forwards the logs of the cluster and what runs on it.", channel: "stable-6.3", csv: "cluster-logging", deployment: "cluster-logging-operator",
    owned: [{ group: "observability.openshift.io", version: "v1", kind: "ClusterLogForwarder", plural: "clusterlogforwarders", description: "Which logs are collected, and where they are sent." }],
  },
  {
    name: "nfd", namespace: "openshift-nfd", displayName: "Node Feature Discovery Operator", description: "Labels nodes by the hardware they have.", channel: "stable", csv: "nfd", deployment: "nfd-controller-manager",
    owned: [{ group: "nfd.openshift.io", version: "v1", kind: "NodeFeatureDiscovery", plural: "nodefeaturediscoveries", description: "How nodes are looked at, and which labels they get." }],
  },
  { name: "compliance-operator", namespace: "openshift-compliance", displayName: "Compliance Operator", description: "Scans the cluster against security profiles.", channel: "stable", csv: "compliance-operator", deployment: "compliance-operator" },
]
const operatorOf = (csv: string) => PACKAGES.find((o) => csv.startsWith(`${o.csv}.v`))

/** Others its catalog has, with the versions of each channel, the newest first. */
const PACKAGES: (Operator & { more?: string[]; versions: string[] })[] = [
  ...OPERATORS.map((o) => ({ ...o, versions: { "web-terminal": ["1.13.0", "1.12.1"], "cluster-logging": ["6.3.2", "6.3.1", "6.3.0"], nfd: ["4.20.0"], "compliance-operator": ["1.8.0", "1.7.1"] }[o.name]! })),
  { name: "file-integrity-operator", namespace: "", displayName: "File Integrity Operator", description: "Checks that the files of the nodes are as they were.", channel: "stable", csv: "file-integrity-operator", deployment: "file-integrity-operator", versions: ["1.3.6", "1.3.5"] },
  { name: "openshift-pipelines-operator-rh", namespace: "", displayName: "Red Hat OpenShift Pipelines", description: "Tekton, installed and kept up to date.", channel: "latest", more: ["pipelines-1.19"], csv: "openshift-pipelines-operator-rh", deployment: "openshift-pipelines-operator", everywhere: true, versions: ["1.20.0", "1.19.2", "1.19.1"] },
]
const packageOf = (name: string) => PACKAGES.find((p) => p.name === name)
/** A channel's versions: one named for a minor (`pipelines-1.19`) has that one's alone. */
const versionsIn = (p: (typeof PACKAGES)[number], channel: string) => {
  const minor = /-(\d+\.\d+)$/.exec(channel)?.[1]
  return p.more?.includes(channel) && minor ? p.versions.filter((v) => v.startsWith(`${minor}.`)) : p.versions
}

/** The types its operators add, each a CRD: what `OPERATORS` own. */
export const OLM_OWNED = OPERATORS.flatMap((o) => o.owned ?? [])

const csvName = (op: Operator, version: string) => `${op.csv}.v${version}`
const labelOf = (op: Operator) => ({ [`${GROUP}/${op.name}.${op.namespace}`]: "" })
const cond = (type: string, status: "True" | "False", at: string, reason: string, message?: string) => ({ type, status, reason, ...(message ? { message } : {}), lastTransitionTime: at })
const healthy = (at: string) => cond("CatalogSourcesUnhealthy", "False", at, "AllCatalogSourcesHealthy", "all available catalogsources are healthy")

/** What it went through to `phase`, and is in now. */
export function csvStatus(phase: string, reason: string, message: string, at: string, before: unknown[] = []) {
  const now = { phase, reason, message, lastTransitionTime: at, lastUpdateTime: at }
  return { ...now, conditions: [...before, now] }
}
const SUCCEEDED = ["Succeeded", "InstallSucceeded", "install strategy completed with no errors"] as const
const ready = (at: string) => [
  { phase: "Pending", reason: "RequirementsUnknown", message: "requirements not yet checked", lastTransitionTime: at, lastUpdateTime: at },
  { phase: "InstallReady", reason: "AllRequirementsMet", message: "all requirements found, attempting install", lastTransitionTime: at, lastUpdateTime: at },
  { phase: "Installing", reason: "InstallSucceeded", message: "waiting for install components to report healthy", lastTransitionTime: at, lastUpdateTime: at },
]

function makeCsv(ctx: BuildCtx, op: Operator, version: string, replaces: string | undefined, ageMs: number): K8sObject {
  const at = ago(ageMs)
  return {
    apiVersion: API,
    kind: "ClusterServiceVersion",
    metadata: meta(ctx, csvName(op, version), op.namespace, ageMs, {
      labels: { "olm.managed": "true", ...labelOf(op) },
      annotations: { "olm.operatorGroup": op.everywhere ? "global-operators" : op.namespace, "olm.operatorNamespace": op.namespace, "olm.targetNamespaces": op.everywhere ? "" : op.namespace },
    }),
    spec: {
      displayName: op.displayName,
      description: op.description,
      version,
      ...(replaces ? { replaces: csvName(op, replaces) } : {}),
      maturity: "stable",
      provider: { name: "Red Hat" },
      installModes: ["OwnNamespace", "SingleNamespace", "MultiNamespace", "AllNamespaces"].map((type) => ({ type, supported: op.everywhere ? type === "AllNamespaces" : type === "OwnNamespace" || type === "SingleNamespace" })),
      install: { strategy: "deployment", spec: { deployments: [{ name: op.deployment }] } },
      ...(op.owned ? { customresourcedefinitions: { owned: op.owned.map((d) => ({ name: `${d.plural}.${d.group}`, kind: d.kind, version: d.version, displayName: d.kind, description: d.description })) } } : {}),
    },
    status: {
      ...csvStatus(...SUCCEEDED, at, ready(at)),
      requirementStatus: [
        { group: GROUP, version: "v1alpha1", kind: "ClusterServiceVersion", name: csvName(op, version), status: "Present", message: "CSV minKubeVersion (1.30.0) less than server version (v1.33.5)" },
        ...(op.owned ?? []).map((d) => ({ group: "apiextensions.k8s.io", version: "v1", kind: "CustomResourceDefinition", name: `${d.plural}.${d.group}`, status: "Present", message: "CRD is present and Established condition is true" })),
        { group: "", version: "v1", kind: "ServiceAccount", name: op.deployment, status: "Present", message: "" },
      ],
    },
  }
}

/** What it has in every other namespace: itself again, to say that it watches there. */
export function copiesOf(ctx: BuildCtx, csv: K8sObject, namespaces: string[]): K8sObject[] {
  if (csv.metadata.annotations?.["olm.targetNamespaces"] !== "") return []
  const own = csv.metadata.namespace!
  const { "olm.targetNamespaces": _, ...annotations } = csv.metadata.annotations
  void _
  return namespaces.filter((ns) => ns !== own).map((ns) => ({
    ...structuredClone(csv),
    metadata: meta(ctx, csv.metadata.name, ns, Date.now() - Date.parse(csv.metadata.creationTimestamp!), { labels: { ...csv.metadata.labels, [COPIED]: own }, annotations }),
    status: { ...structuredClone(csv.status), reason: "Copied", message: `The operator is running in ${own} but is managing this namespace` },
  }))
}

/** What runs it: its Deployment and all beneath, which the version owns. */
function runs(ctx: BuildCtx, op: Operator, csv: K8sObject, version: string, ageMs: number): K8sObject[] {
  const chain = makeDeploymentChain(ctx, csv, { name: op.deployment, image: `registry.redhat.io/${op.namespace}/${op.deployment}:v${version}`, replicas: 1, port: 8443, labels: { name: op.deployment }, ageMs })
  for (const o of chain) {
    if (o.kind === "Deployment") o.metadata.labels = { ...o.metadata.labels, "olm.managed": "true", "olm.owner": csv.metadata.name, "olm.owner.kind": csv.kind, "olm.owner.namespace": op.namespace }
    if (o.kind === "Service") o.spec.ports = [{ name: "https-metrics", port: 8443, targetPort: 8443, protocol: "TCP" }]
  }
  return chain
}

function makePlan(ctx: BuildCtx, op: Operator, sub: K8sObject, version: string, phase: "Complete" | "RequiresApproval", generation: number, ageMs: number): K8sObject {
  const csv = csvName(op, version)
  const manual = sub.spec.installPlanApproval === "Manual"
  const complete = phase === "Complete"
  const step = (group: string, v: string, kind: string, name: string) => ({ resolving: csv, status: complete ? "Created" : "Unknown", resource: { group, version: v, kind, name, sourceName: sub.spec.source, sourceNamespace: CATALOG_NS } })
  const role = `${csv}-${ctx.r.hash(10)}`
  return {
    apiVersion: API,
    kind: "InstallPlan",
    metadata: meta(ctx, `install-${ctx.r.hash(5)}`, op.namespace, ageMs, { generateName: "install-", labels: labelOf(op), ownerReferences: [{ ...ownerRef(sub), controller: false }] }),
    spec: { approval: manual ? "Manual" : "Automatic", approved: complete, clusterServiceVersionNames: [csv], generation },
    status: {
      phase,
      catalogSources: [sub.spec.source],
      ...(complete ? { startTime: ago(ageMs - 1000), conditions: [{ type: "Installed", status: "True", lastTransitionTime: ago(ageMs - 20_000), lastUpdateTime: ago(ageMs - 20_000) }] } : {}),
      plan: [
        step(GROUP, "v1alpha1", "ClusterServiceVersion", csv),
        ...(op.owned ?? []).map((d) => step("apiextensions.k8s.io", "v1", "CustomResourceDefinition", `${d.plural}.${d.group}`)),
        step("", "v1", "ServiceAccount", op.deployment),
        step("rbac.authorization.k8s.io", "v1", "ClusterRole", role),
        step("rbac.authorization.k8s.io", "v1", "ClusterRoleBinding", role),
      ],
    },
  }
}

const planRef = (p: K8sObject) => ({ apiVersion: API, kind: "InstallPlan", name: p.metadata.name, namespace: p.metadata.namespace, uid: p.metadata.uid })

function makeSubscription(ctx: BuildCtx, op: Pick<Operator, "name" | "namespace" | "channel">, ageMs: number, manual = false): K8sObject {
  return {
    apiVersion: API,
    kind: "Subscription",
    metadata: meta(ctx, op.name, op.namespace, ageMs, { labels: { [`${GROUP}/${op.name}.${op.namespace}`]: "" } }),
    spec: { name: op.name, channel: op.channel, source: "redhat-operators", sourceNamespace: CATALOG_NS, installPlanApproval: manual ? "Manual" : "Automatic" },
    status: { lastUpdated: ago(ageMs), conditions: [healthy(ago(ageMs))] },
  }
}

/** What approving a plan makes, in its turn: the version, not running yet, and what runs it. */
export function installPlan(ctx: BuildCtx, plan: K8sObject): { csv: K8sObject; runs: K8sObject[] } | undefined {
  const name: string = plan.spec.clusterServiceVersionNames[0]
  const found = operatorOf(name)
  if (!found) return undefined
  const op = { ...found, namespace: plan.metadata.namespace! }
  const version = name.slice(op.csv.length + 2)
  const csv = makeCsv(ctx, op, version, undefined, 0)
  const at = new Date().toISOString()
  csv.status = { ...csv.status, ...csvStatus("Installing", "InstallWaiting", `installing: waiting for deployment ${op.deployment} to become ready: deployment "${op.deployment}" not available: Deployment does not have minimum availability.`, at, ready(at).slice(0, 2)) }
  return { csv, runs: runs(ctx, op, csv, version, 0) }
}

export const succeeded = (csv: K8sObject) => ({ ...csv.status, ...csvStatus(...SUCCEEDED, new Date().toISOString(), csv.status.conditions) })

/**
 * What a new Subscription gets: its install plan, and its status naming it;
 * that its package or version isn't there, where it isn't.
 */
export function resolveSubscription(ctx: BuildCtx, sub: K8sObject): { status: K8sObject["status"]; plan?: K8sObject } {
  const at = new Date().toISOString()
  const p = packageOf(sub.spec.name)
  const versions = p && [p.channel, ...(p.more ?? [])].includes(sub.spec.channel) ? versionsIn(p, sub.spec.channel) : []
  const version = sub.spec.startingCSV ? versions.find((v) => csvName(p!, v) === sub.spec.startingCSV) : versions[0]
  if (!p || !version) {
    return { status: { lastUpdated: at, conditions: [healthy(at), cond("ResolutionFailed", "True", at, "ConstraintsNotSatisfiable", `constraints not satisfiable: no operators found in channel ${sub.spec.channel} of package ${sub.spec.name} in the catalog referenced by subscription ${sub.metadata.name}, subscription ${sub.metadata.name} exists`)] } }
  }
  const plan = makePlan(ctx, { ...p, namespace: sub.metadata.namespace! }, sub, version, "RequiresApproval", 1, 0)
  plan.spec.approved = sub.spec.installPlanApproval !== "Manual"
  return {
    plan,
    status: { state: "UpgradePending", currentCSV: csvName(p, version), installPlanRef: planRef(plan), installPlanGeneration: 1, lastUpdated: at, conditions: [healthy(at), cond("InstallPlanPending", "True", at, "RequiresApproval")] },
  }
}

/** What a Subscription says while its approved plan is carried out, and once it is. */
export function subscriptionStatus(sub: K8sObject, doing: "Installing" | "done") {
  const at = new Date().toISOString()
  const { status } = sub
  return doing === "done"
    ? { ...status, state: "AtLatestKnown", installedCSV: status.currentCSV, lastUpdated: at, conditions: [healthy(at)] }
    : { ...status, lastUpdated: at, conditions: [healthy(at), cond("InstallPlanPending", "True", at, "Installing")] }
}

/** On its own random stream, after the namespaces its copies go to. */
export function olmObjects(c: ClusterSeed, ctx: BuildCtx): K8sObject[] {
  if (!hasOpenShift(c)) return []
  const t: BuildCtx = { ...ctx, r: rng(`olm:${c.name}`) }
  const out: K8sObject[] = []
  const installed = (c.ageDays - 1) * DAY
  const namespaces = c.namespaces.map((n) => n.name)

  // ---- the catalogs, each a pod that serves it
  const catalog = (name: string, displayName: string, publisher: string, image: string, ageMs: number, up = true) => {
    const cs: K8sObject = {
      apiVersion: API,
      kind: "CatalogSource",
      metadata: meta(t, name, CATALOG_NS, ageMs),
      spec: { displayName, publisher, sourceType: "grpc", image, priority: up ? -100 : 0, updateStrategy: { registryPoll: { interval: "10m" } } },
      status: {
        connectionState: { address: `${name}.${CATALOG_NS}.svc:50051`, lastConnect: ago(up ? t.r.int(1, 9) * DAY : 2 * MIN), lastObservedState: up ? "READY" : "TRANSIENT_FAILURE" },
        registryService: { createdAt: ago(ageMs), port: "50051", protocol: "grpc", serviceName: name, serviceNamespace: CATALOG_NS },
      },
    }
    const template = { metadata: { labels: { "olm.catalogSource": name, "olm.managed": "true" } }, spec: { containers: [{ name: "registry-server", image }] } }
    out.push(cs, makePod(t, cs, template, `${name}-${t.r.hash(5)}`, up ? "Running" : "ImagePullBackOff", up ? t.r.int(3, 40) * HOUR : 3 * HOUR))
  }
  const index = (name: string) => `registry.redhat.io/redhat/${name}-operator-index:v4.20`
  catalog("redhat-operators", "Red Hat Operators", "Red Hat", index("redhat"), installed)
  catalog("certified-operators", "Certified Operators", "Red Hat", index("certified"), installed)
  catalog("community-operators", "Community Operators", "Red Hat", index("community"), installed)
  catalog("acme-operators", "Acme Operators", "Acme platform team", "registry.acme.io/platform/operator-index:v4.20", 3 * HOUR, false)

  // ---- what the catalog offers
  for (const p of PACKAGES) {
    const channel = (name: string) => {
      const entries = versionsIn(p, name).map((version) => ({ name: csvName(p, version), version }))
      return { name, currentCSV: entries[0].name, currentCSVDesc: { displayName: p.displayName, description: p.description, version: entries[0].version }, entries }
    }
    out.push({
      apiVersion: `${PACKAGES_GROUP}/v1`,
      kind: "PackageManifest",
      metadata: meta(t, p.name, CATALOG_NS, installed, { labels: { catalog: "redhat-operators", "catalog-namespace": CATALOG_NS, provider: "Red Hat" } }),
      spec: {},
      status: { packageName: p.name, catalogSource: "redhat-operators", catalogSourceDisplayName: "Red Hat Operators", catalogSourceNamespace: CATALOG_NS, catalogSourcePublisher: "Red Hat", provider: { name: "Red Hat" }, defaultChannel: p.channel, channels: [p.channel, ...(p.more ?? [])].map(channel) },
    })
  }

  // ---- which namespaces the operators of each watch
  const group = (namespace: string, name: string, everywhere: boolean, ageMs: number) =>
    out.push({ apiVersion: `${GROUP}/v1`, kind: "OperatorGroup", metadata: meta(t, name, namespace, ageMs), spec: { ...(everywhere ? {} : { targetNamespaces: [namespace] }), upgradeStrategy: "Default" }, status: { lastUpdated: ago(ageMs), namespaces: [everywhere ? "" : namespace] } })
  group("openshift-operators", "global-operators", true, installed)
  group(OLM_NS, "olm-operators", false, installed)
  group("openshift-logging", "openshift-logging", false, 60 * DAY)
  group("openshift-compliance", "openshift-compliance", false, 2 * HOUR)
  // It has no targetNamespaces, so its operator would watch every one, which that one can't.
  group("openshift-nfd", "openshift-nfd", true, 5 * HOUR)
  group("openshift-lightspeed", "openshift-lightspeed", false, 26 * HOUR)

  // ---- OLM's own, which no Subscription asked for
  const at = ago(installed)
  out.push({
    apiVersion: API,
    kind: "ClusterServiceVersion",
    metadata: meta(t, "packageserver", OLM_NS, installed, { labels: { "olm.version": "0.0.1-snapshot" }, annotations: { "olm.operatorGroup": "olm-operators", "olm.operatorNamespace": OLM_NS, "olm.targetNamespaces": OLM_NS } }),
    spec: { displayName: "Package Server", description: "Represents an Operator package that is available from a given CatalogSource.", version: "0.0.1-snapshot", maturity: "alpha", provider: { name: "Red Hat" }, minKubeVersion: "1.11.0", install: { strategy: "deployment", spec: { deployments: [{ name: "packageserver" }] } } },
    status: { ...csvStatus(...SUCCEEDED, at, ready(at)), requirementStatus: [] },
  })

  // ---- the operators added
  const add = (name: string, versions: { from?: string; installed?: string; next?: string }, ageMs: number, manual: boolean) => {
    const op = OPERATORS.find((o) => o.name === name)!
    const sub = makeSubscription(t, op, ageMs, manual)
    const plans: K8sObject[] = []
    if (versions.from) plans.push(makePlan(t, op, sub, versions.from, "Complete", 1, ageMs))
    const since = versions.from ? Math.min(ageMs, 20 * DAY) : ageMs
    if (versions.installed) {
      const csv = makeCsv(t, op, versions.installed, versions.from, since)
      plans.push(makePlan(t, op, sub, versions.installed, "Complete", plans.length + 1, since))
      sub.status = { ...sub.status, state: "AtLatestKnown", currentCSV: csv.metadata.name, installedCSV: csv.metadata.name }
      if (name === "nfd") csv.status = { ...csv.status, ...csvStatus("Failed", "UnsupportedOperatorGroup", "AllNamespaces InstallModeType not supported, cannot configure to watch all namespaces", ago(since - MIN), ready(ago(since)).slice(0, 1)) }
      else out.push(...runs(t, op, csv, versions.installed, since))
      if (name === "nfd") csv.metadata.annotations!["olm.targetNamespaces"] = ""
      out.push(csv, ...(op.everywhere ? copiesOf(t, csv, namespaces) : []))
    }
    if (versions.next) {
      const waiting = ago(95 * MIN)
      plans.push(makePlan(t, op, sub, versions.next, "RequiresApproval", plans.length + 1, 95 * MIN))
      sub.status = { ...sub.status, state: "UpgradePending", currentCSV: csvName(op, versions.next), conditions: [healthy(ago(ageMs)), cond("InstallPlanPending", "True", waiting, "RequiresApproval")] }
    }
    const last = plans[plans.length - 1]
    sub.status = { ...sub.status, installPlanRef: planRef(last), installPlanGeneration: plans.length }
    out.push(sub, ...plans)
  }
  add("web-terminal", { from: "1.12.1", installed: "1.13.0" }, 90 * DAY, false)
  add("cluster-logging", { from: "6.3.0", installed: "6.3.1", next: "6.3.2" }, 60 * DAY, true)
  add("nfd", { installed: "4.20.0" }, 5 * HOUR, false)
  add("compliance-operator", { next: "1.8.0" }, 2 * HOUR, true)
  const lost = makeSubscription(t, { name: "lightspeed-operator", namespace: "openshift-lightspeed", channel: "tech-preview" }, 26 * HOUR)
  lost.status.conditions.push(cond("ResolutionFailed", "True", ago(26 * HOUR), "ConstraintsNotSatisfiable", "constraints not satisfiable: no operators found in channel tech-preview of package lightspeed-operator in the catalog referenced by subscription lightspeed-operator, subscription lightspeed-operator exists"))
  out.push(lost)
  return out
}

/** A line of OLM's two operators, of the objects each looks after. Nothing for another container. */
export function olmLogLine(container: string, objs: K8sObject[], r: Rng, at: string): string | undefined {
  if (container !== "olm-operator" && container !== "catalog-operator") return undefined
  const id = r.hash(5)
  const line = (level: string, msg: string, rest: string) => `${at} time="${at.replace(/\.\d+Z$/, "Z")}" level=${level} msg="${msg}" ${rest}`
  const own = objs.filter((o) => isOlm(o) && (container === "olm-operator" ? isCsv(o) && !isCopiedCsv(o) : o.kind !== "ClusterServiceVersion" && o.kind !== "OperatorGroup"))
  if (!own.length) return line("info", "synced", `id=${id}`)
  const o = r.pick(own)
  const { name, namespace } = o.metadata
  if (isCsv(o)) {
    const failed = o.status?.phase === "Failed"
    return line(failed ? "warning" : "info", failed ? (o.status.message as string) : "install strategy successful", `csv=${name} id=${id} namespace=${namespace} phase=${o.status?.phase} strategy=deployment`)
  }
  if (isInstallPlan(o)) return line("info", "syncing", `id=${id} ip=${name} namespace=${namespace} phase=${o.status?.phase}`)
  if (isOlmSubscription(o)) return line("info", r.pick(["checking if subscriptions need update", "resolving subscriptions in namespace", "no subscriptions were updated"]), `id=${id} namespace=${namespace}`)
  return line("info", "evaluating current pod", `catalogsource.name=${name} catalogsource.namespace=${namespace} correctHash=true correctImages=true id=${id}`)
}
