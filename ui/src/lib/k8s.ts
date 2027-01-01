import { onTheHub } from "@/api/idp"
import type { K8sObject, ObjectRef, ResourceType, TypeRef } from "@/api/types"

export function apiVersionOf(group: string, version: string): string {
  return group ? `${group}/${version}` : version
}

export function parseApiVersion(apiVersion: string): { group: string; version: string } {
  const i = apiVersion.lastIndexOf("/")
  return i < 0 ? { group: "", version: apiVersion } : { group: apiVersion.slice(0, i), version: apiVersion.slice(i + 1) }
}

type MaybeBuiltIn = (K8sObject & { $builtIn?: string }) | undefined

/**
 * A built-in the IDP serves itself: one of the Pages, views, forms, Profiles
 * and Themes it ships with, which the hub holds no copy of. Saving a change
 * to it creates the hub's copy, which customizes it.
 */
export function isBuiltIn(obj: MaybeBuiltIn): boolean {
  return obj?.$builtIn === "original"
}

/** A hub object that replaces a built-in; deleting it resets it to the built-in. */
export function isCustomized(obj: MaybeBuiltIn): boolean {
  return obj?.$builtIn === "customized"
}

/** Read when shown, not at load: where copies are saved comes with the backend's config. */
export const builtInReason = () => `Ships with Kubernetic, so it can't be deleted. Changing it saves a customized copy ${onTheHub()}, which you can reset to this one at any time.`

export const customizedReason = () => `Customizes one that ships with Kubernetic. Resetting deletes this copy (saved ${onTheHub()}) and brings back the built-in.`

export function typeKey(t: { group: string; resource: string }): string {
  return t.group ? `${t.resource}.${t.group}` : t.resource
}

export function refOf(type: TypeRef, obj: K8sObject & { $cluster?: string }): ObjectRef {
  return {
    cluster: obj.$cluster ?? type.cluster,
    group: type.group,
    version: type.version,
    resource: type.resource,
    namespace: obj.metadata.namespace,
    name: obj.metadata.name,
  }
}

/** Resolves the resource type of an object from a discovery list. */
export function typeOfObject(types: ResourceType[] | undefined, obj: K8sObject): ResourceType | undefined {
  const { group } = parseApiVersion(obj.apiVersion)
  return types?.find((t) => t.group === group && t.kind === obj.kind)
}

function condition(obj: K8sObject, type: string): { status?: string; reason?: string; message?: string } | undefined {
  return obj.status?.conditions?.find((c: { type: string }) => c.type === type)
}

/**
 * Whether `obj` is only its metadata and its row's cells (a metadata-only
 * list's, `ListQuery.metadataOnly`): nothing else but the portal's own `$`
 * fields.
 */
export function isPartial(obj: K8sObject): boolean {
  const o = obj as K8sObject & { $cells?: unknown }
  return o.$cells !== undefined && Object.keys(o).every((k) => k === "apiVersion" || k === "kind" || k === "metadata" || k.startsWith("$"))
}

/** A count the API server printed: `3`, or `"3"`. */
const count = (v: unknown) => (typeof v === "number" ? v : Number.parseInt(String(v ?? ""), 10) || 0)

/** `"2/3"`, as a Ready cell prints ready of wanted. */
function readyOf(v: unknown): { ready: number; want: number } | undefined {
  const m = /^(\d+)\/(\d+)$/.exec(String(v ?? ""))
  return m ? { ready: Number(m[1]), want: Number(m[2]) } : undefined
}

const TRIVY = "aquasecurity.github.io"

/** Trivy Operator's reports that count findings by severity, `<resource>` by kind. */
const TRIVY_REPORTS = ["VulnerabilityReport", "ExposedSecretReport", "ConfigAuditReport", "RbacAssessmentReport", "InfraAssessmentReport"].flatMap((k) => [k, `Cluster${k}`]).filter((k) => k !== "ClusterExposedSecretReport")

/** One's word, from its counts: the worst severity it found, Clean for none. */
function worstSeverity(of: (severity: string) => unknown): string {
  return ["Critical", "High", "Medium", "Low", "Unknown"].find((s) => count(of(s)) > 0) ?? "Clean"
}
const trivyCells = (c: Record<string, unknown>) => worstSeverity((s) => c[s])
/** A benchmark's: Pending until its first run. */
const complianceOf = (fail: unknown, pass: unknown) => (fail == null && pass == null ? "Pending" : count(fail) > 0 ? "Fail" : "Pass")

/**
 * The types whose `displayStatus` their printed cells say, by `group/resource`:
 * read from them, it is the same word it is from the object whole. So a list
 * that shows or filters by `$status` of one of these may be metadata-only.
 */
const FROM_CELLS: Record<string, (cells: Record<string, unknown>) => string | undefined> = {
  // kubectl's Status: a container's waiting or terminated reason, else the phase.
  "/pods": (c) => (c.Status as string | undefined) || undefined,
  "apps/deployments": (c) => replicated(readyOf(c.Ready)),
  "apps/statefulsets": (c) => replicated(readyOf(c.Ready)),
  "apps/daemonsets": (c) => (count(c.Ready) >= count(c.Desired) ? "Available" : "Progressing"),
  "apps/replicasets": (c) => (count(c.Desired) === 0 ? "ScaledDown" : count(c.Ready) >= count(c.Desired) ? "Available" : "Progressing"),
  // Printed since Kubernetes 1.30: Complete, Failed, Suspended, Running, and the targets on the way to the first two.
  "batch/jobs": (c) => {
    const s = c.Status as string | undefined
    if (!s) return undefined
    return s === "SuccessCriteriaMet" ? "Complete" : s === "FailureTarget" ? "Failed" : s === "Complete" || s === "Failed" || s === "Suspended" ? s : "Running"
  },
  // The API server prints `True`; a boolean is read alike.
  "batch/cronjobs": (c) => (/^true$/i.test(String(c.Suspend)) ? "Suspended" : count(c.Active) > 0 ? "Running" : "Scheduled"),
  // `Ready`, or `Ready,SchedulingDisabled` while cordoned.
  "/nodes": (c) => (c.Status === undefined ? undefined : String(c.Status).split(",")[0] === "Ready" ? "Ready" : "NotReady"),
  "/namespaces": (c) => (c.Status as string | undefined) || undefined,
  "/persistentvolumeclaims": (c) => (c.Status as string | undefined) || undefined,
  "/persistentvolumes": (c) => (c.Status as string | undefined) || undefined,
  "/services": (c) => (c.Type as string | undefined) || undefined,
  "/events": (c) => (c.Type as string | undefined) || undefined,
  "tekton.dev/pipelineruns": tektonRun,
  "tekton.dev/taskruns": tektonRun,
  "argoproj.io/workflows": argoWorkflow,
  ...Object.fromEntries(TRIVY_REPORTS.map((k) => [`${TRIVY}/${k.toLowerCase()}s`, trivyCells])),
  [`${TRIVY}/clustercompliancereports`]: (c) => complianceOf(c.Fail, c.Pass),
  // Whole, one is some 100 KB (an operator's manifests and its icon), and there may be a copy in every namespace.
  "operators.coreos.com/clusterserviceversions": (c) => (c.Phase as string | undefined) || "Pending",
}

/** An Argo Workflow's phase, which its CRD prints as its Status. None before its controller saw it. */
function argoWorkflow(c: Record<string, unknown>): string {
  return c.Status ? String(c.Status) : "Pending"
}

/** A Tekton run's word: the reason of its one condition, `Succeeded`, which its CRD prints. None before its controller saw it. */
function tektonRun(c: Record<string, unknown>): string {
  if (c.Reason) return String(c.Reason)
  return c.Succeeded === "True" ? "Succeeded" : c.Succeeded === "False" ? "Failed" : "Pending"
}

/** As `displayStatus` says a Deployment or StatefulSet is, from ready of wanted. */
function replicated(r: { ready: number; want: number } | undefined): string | undefined {
  if (!r) return undefined
  if (r.want === 0) return "ScaledDown"
  if (r.ready >= r.want) return "Available"
  return r.ready === 0 ? "Unavailable" : "Progressing"
}

/** `FROM_CELLS`' types, by `group/resource`. */
export const STATUS_FROM_CELLS: ReadonlySet<string> = new Set(Object.keys(FROM_CELLS))

/** `FROM_CELLS`' types, by `group/Kind`: what a partial object says it is. */
const FROM_CELLS_BY_KIND: Record<string, (cells: Record<string, unknown>) => string | undefined> = {
  "/Pod": FROM_CELLS["/pods"],
  "apps/Deployment": FROM_CELLS["apps/deployments"],
  "apps/StatefulSet": FROM_CELLS["apps/statefulsets"],
  "apps/DaemonSet": FROM_CELLS["apps/daemonsets"],
  "apps/ReplicaSet": FROM_CELLS["apps/replicasets"],
  "batch/Job": FROM_CELLS["batch/jobs"],
  "batch/CronJob": FROM_CELLS["batch/cronjobs"],
  "/Node": FROM_CELLS["/nodes"],
  "/Namespace": FROM_CELLS["/namespaces"],
  "/PersistentVolumeClaim": FROM_CELLS["/persistentvolumeclaims"],
  "/PersistentVolume": FROM_CELLS["/persistentvolumes"],
  "/Service": FROM_CELLS["/services"],
  "/Event": FROM_CELLS["/events"],
  "tekton.dev/PipelineRun": tektonRun,
  "tekton.dev/TaskRun": tektonRun,
  "argoproj.io/Workflow": argoWorkflow,
  ...Object.fromEntries(TRIVY_REPORTS.map((k) => [`${TRIVY}/${k}`, trivyCells])),
  [`${TRIVY}/ClusterComplianceReport`]: FROM_CELLS[`${TRIVY}/clustercompliancereports`],
  "operators.coreos.com/ClusterServiceVersion": FROM_CELLS["operators.coreos.com/clusterserviceversions"],
}

/** Strimzi's: what it couldn't do is a condition of type NotReady, beside no Ready at all, but for a topic, whose Ready is False. */
function strimziStatus(obj: K8sObject): string | undefined {
  const { status } = obj
  const is = (type: string) => condition(obj, type)?.status === "True"
  if (is("ReconciliationPaused")) return "Paused"
  if (is("NotReady") || condition(obj, "Ready")?.status === "False") return "NotReady"
  if (is("Unmanaged")) return "Unmanaged"
  // A connector can be ready and yet move nothing, as it was told.
  const state = { PAUSED: "Paused", STOPPED: "Stopped", UNASSIGNED: "Pending" }[status?.connectorStatus?.connector?.state as string]
  if (is("Ready")) return state ?? "Ready"
  switch (obj.kind) {
    case "KafkaNodePool":
      // It has no condition of its own: its Kafka says how its nodes are.
      return undefined
    case "KafkaRebalance":
      // Its state is the type of its condition: PendingProposal, ProposalReady, Rebalancing…
      return status?.conditions?.find((c: { status: string }) => c.status === "True")?.type ?? "Pending"
    case "StrimziPodSet":
      if (!status) return "Pending"
      return (status.readyPods ?? 0) >= (status.pods ?? 0) ? "Ready" : "Progressing"
  }
  return "Pending"
}

/** Longhorn's: a volume by its replicas while it is attached, a node by what keeps replicas off it. Nothing for a kind that says none. */
function longhornStatus(obj: K8sObject): string | undefined {
  const { spec, status } = obj
  switch (obj.kind) {
    case "Volume":
      // A detached one's robustness is unknown, unless it has no replica left to attach.
      return status?.robustness === "faulted" || status?.state === "attached" ? status.robustness : status?.state || "Pending"
    case "Replica":
      if (spec?.failedAt) return "failed"
      return spec?.nodeID ? status?.currentState || "Pending" : "unscheduled"
    case "Engine":
    case "InstanceManager":
      return status?.currentState || "Pending"
    case "Node": {
      const ready = condition(obj, "Ready")
      if (ready?.status !== "True") return ready?.reason || "NotReady"
      if (spec?.evictionRequested) return "Evicting"
      if (spec?.allowScheduling === false) return "SchedulingDisabled"
      const schedulable = condition(obj, "Schedulable")
      if (schedulable?.status === "False") return schedulable.reason || "Unschedulable"
      // Its disks have conditions of their own: any that takes no replica.
      const disks = Object.values((status?.diskStatus ?? {}) as Record<string, { conditions?: { type: string; status: string; reason?: string }[] }>)
      const refusing = disks.flatMap((d) => d.conditions ?? []).find((c) => (c.type === "Ready" || c.type === "Schedulable") && c.status === "False")
      return refusing ? refusing.reason || "DiskUnschedulable" : "Ready"
    }
    case "Snapshot":
      if (status?.readyToUse) return "Ready"
      return status?.markRemoved ? "Removed" : status?.error ? "Error" : "Pending"
    case "Backup":
      return status?.state || "Pending"
    case "BackupTarget":
      if (!spec?.backupTargetURL) return "NotSet"
      if (status?.available) return "Available"
      return condition(obj, "Unavailable")?.status === "True" ? "Unavailable" : "Pending"
  }
}

const CLUSTER_API_GROUPS = new Set(["cluster.x-k8s.io", "controlplane.cluster.x-k8s.io"])

/**
 * Cluster API's: its conditions rather than its phase, which stays
 * Provisioned for a cluster none of whose machines work. What a version
 * without them says (v1beta1) is its phase.
 */
function clusterApiStatus(obj: K8sObject): string | undefined {
  const { spec, status } = obj
  const is = (type: string, value: "True" | "False") => condition(obj, type)?.status === value
  // Pausing a Cluster pauses all that is of it, which only their conditions say.
  const paused = spec?.paused || is("Paused", "True")
  switch (obj.kind) {
    case "Cluster":
      if (status?.phase === "Failed" || status?.phase === "Deleting") return status.phase
      if (paused) return "Paused"
      if (status?.phase !== "Provisioned") return status?.phase || "Pending"
      if (is("ControlPlaneInitialized", "False")) return "Provisioning"
      if (is("RemoteConnectionProbe", "False")) return "Unreachable"
      if (is("ControlPlaneAvailable", "False")) return "Unavailable"
      if (is("Available", "False")) return "Degraded"
      if (is("RollingOut", "True")) return "RollingOut"
      return is("Available", "True") ? "Available" : status.phase
    case "MachineDeployment":
    case "MachineSet":
    case "MachinePool":
    case "KubeadmControlPlane": {
      if (paused) return "Paused"
      if (spec?.replicas === 0 && !status?.replicas) return "ScaledDown"
      if (obj.kind === "KubeadmControlPlane" && is("Initialized", "False")) return "Initializing"
      const available = status?.availableReplicas ?? 0
      // A MachineSet has no Available of its own: its counts say it.
      if (is("Available", "False") || (obj.kind === "MachineSet" && available < (spec?.replicas ?? 1))) return available ? "Degraded" : "Unavailable"
      const doing = ["RollingOut", "ScalingUp", "ScalingDown"].find((t) => is(t, "True"))
      if (doing) return doing
      return is("Available", "True") || obj.kind === "MachineSet" ? "Available" : status?.phase
    }
    case "Machine":
      if (status?.phase !== "Running") return status?.phase || "Pending"
      if (is("HealthCheckSucceeded", "False")) return "Unhealthy"
      return is("Ready", "False") || condition(obj, "Ready")?.status === "Unknown" ? "NotReady" : "Running"
    case "MachineHealthCheck":
      if (paused) return "Paused"
      if (status?.expectedMachines === undefined) return "Pending"
      if ((status.currentHealthy ?? 0) >= status.expectedMachines) return "Healthy"
      return is("RemediationAllowed", "False") ? "RemediationStopped" : "Unhealthy"
    case "ClusterClass": {
      if (paused) return "Paused"
      const failing = ["RefVersionsUpToDate", "VariablesReady"].map((t) => condition(obj, t)).find((c) => c?.status === "False")
      return failing ? failing.reason || "NotReady" : is("VariablesReady", "True") ? "Ready" : undefined
    }
  }
}

/** OpenShift's, by group: some share their kinds with others' (Knative's Route, Cluster API's Machine). */
function openshiftStatus(group: string, obj: K8sObject): string | undefined {
  const { spec, status } = obj
  const is = (type: string, value = "True") => condition(obj, type)?.status === value
  switch (`${group}/${obj.kind}`) {
    case "config.openshift.io/ClusterVersion":
      if (is("Failing")) return "Failing"
      if (is("Progressing")) return "Updating"
      return is("Available") ? "Available" : status?.conditions ? "Unavailable" : "Pending"
    case "config.openshift.io/ClusterOperator":
      // The worst it says of itself. One that says nothing yet is being installed.
      if (is("Available", "False")) return "Unavailable"
      if (is("Degraded")) return "Degraded"
      if (is("Progressing")) return "Progressing"
      return is("Available") ? "Available" : "Pending"
    case "machineconfiguration.openshift.io/MachineConfigPool":
      if (is("Degraded")) return "Degraded"
      if (spec?.paused) return "Paused"
      return is("Updated") ? "Updated" : is("Updating") ? "Updating" : "Pending"
    case "machine.openshift.io/MachineSet": {
      const wanted = spec?.replicas ?? 1
      const available = status?.availableReplicas ?? 0
      if (!wanted && !status?.replicas) return "ScaledDown"
      // More than it wants are on their way out.
      return available === wanted && (status?.replicas ?? 0) === wanted ? "Available" : available ? "Progressing" : "Unavailable"
    }
    case "machine.openshift.io/Machine":
      return status?.phase || "Pending"
    case "route.openshift.io/Route": {
      // Each router says whether it took it: one that did is enough to be reached by.
      const admitted = ((status?.ingress ?? []) as { conditions?: { type: string; status: string; reason?: string }[] }[]).flatMap((i) => i.conditions ?? []).filter((c) => c.type === "Admitted")
      if (admitted.some((c) => c.status === "True")) return "Admitted"
      const refused = admitted.find((c) => c.status === "False")
      return refused ? refused.reason || "Rejected" : "Pending"
    }
  }
}

/** Operator Lifecycle Manager's: Knative and others have a Subscription too. */
function olmStatus(obj: K8sObject): string | undefined {
  const { status } = obj
  const is = (type: string) => condition(obj, type)?.status === "True"
  switch (obj.kind) {
    case "Subscription": {
      const failed = ["ResolutionFailed", "InstallPlanFailed", "BundleUnpackFailed"].find(is)
      if (failed) return failed
      // Its state is UpgradePending for the first install too, and until the plan it waits for is done.
      const plan = condition(obj, "InstallPlanPending")
      // At the latest, no plan is running: OLM can write a finished one's "Installing" back, over and over, for minutes.
      if (status?.state !== "AtLatestKnown" && plan?.status === "True" && plan.reason === "Installing") return "Installing"
      if (status?.state === "UpgradePending") return status.installedCSV ? "UpgradePending" : plan?.status === "True" ? plan.reason || "Pending" : "Pending"
      // What is installed runs on, but no upgrade can be found for it.
      if (is("CatalogSourcesUnhealthy")) return "CatalogSourcesUnhealthy"
      // OLM says nothing of one it doesn't look at: in a namespace with no OperatorGroup, or with several.
      return status?.state || "Pending"
    }
    case "CatalogSource":
      return status?.connectionState?.lastObservedState || status?.reason || "Pending"
    case "OperatorGroup": {
      const wrong = ((status?.conditions ?? []) as { type: string; status: string; reason?: string }[]).find((c) => c.status === "True")
      return wrong ? wrong.reason || wrong.type : status?.lastUpdated ? "Ready" : "Pending"
    }
    case "ClusterServiceVersion":
    case "InstallPlan":
      return status?.phase || "Pending"
  }
}

/** Whether any of Gatekeeper's pods says it couldn't take this template or constraint. */
const gatekeeperErrors = (obj: K8sObject): boolean => !!obj.status?.byPod?.some((p: { errors?: unknown[] }) => p.errors?.length)

/**
 * The one-word status kubectl would print. Known kinds get kubectl's logic;
 * custom resources fall back to common conventions (phase, health, Ready).
 * An object that is only its metadata and cells (`isPartial`) has it from
 * those, for the types that print it (`STATUS_FROM_CELLS`).
 */
export function displayStatus(obj: K8sObject | undefined): string | undefined {
  if (!obj?.kind) return undefined
  if (obj.metadata?.deletionTimestamp) return "Terminating"
  if (isPartial(obj)) {
    const fromCells = FROM_CELLS_BY_KIND[`${parseApiVersion(obj.apiVersion).group}/${obj.kind}`]
    return fromCells?.((obj as K8sObject & { $cells: Record<string, unknown> }).$cells)
  }
  if (/^(kafka|core)\.strimzi\.io$/.test(parseApiVersion(obj.apiVersion).group)) return strimziStatus(obj)
  // Longhorn's kinds share names with others' (Node, Backup), and say how they are in words of their own.
  if (parseApiVersion(obj.apiVersion).group === "longhorn.io") {
    const status = longhornStatus(obj)
    if (status) return status
  }
  // Cluster API's Cluster shares its name with the portal's and others', and its phase says little.
  if (CLUSTER_API_GROUPS.has(parseApiVersion(obj.apiVersion).group)) {
    const status = clusterApiStatus(obj)
    if (status) return status
  }
  if (parseApiVersion(obj.apiVersion).group === TRIVY) {
    if (TRIVY_REPORTS.includes(obj.kind)) return obj.report?.summary && worstSeverity((s) => obj.report.summary[`${s.toLowerCase()}Count`])
    if (obj.kind !== "ClusterComplianceReport") return undefined
    return complianceOf(obj.status?.summary?.failCount, obj.status?.summary?.passCount)
  }
  const openshift = openshiftStatus(parseApiVersion(obj.apiVersion).group, obj)
  if (openshift) return openshift
  if (parseApiVersion(obj.apiVersion).group === "operators.coreos.com") {
    const status = olmStatus(obj)
    if (status) return status
  }
  switch (obj.kind) {
    case "Pod": {
      const waiting = obj.status?.containerStatuses?.find((c: { state?: { waiting?: unknown } }) => c.state?.waiting)
      if (waiting?.state?.waiting?.reason) return waiting.state.waiting.reason
      const terminated = obj.status?.containerStatuses?.find((c: { state?: { terminated?: unknown } }) => c.state?.terminated)
      if (terminated?.state?.terminated?.reason) return terminated.state.terminated.reason
      return obj.status?.phase
    }
    case "Node":
      return condition(obj, "Ready")?.status === "True" ? "Ready" : "NotReady"
    case "Deployment":
    case "StatefulSet": {
      const want = obj.spec?.replicas ?? 1
      const ready = obj.status?.readyReplicas ?? 0
      if (want === 0) return "ScaledDown"
      if (ready >= want) return "Available"
      return ready === 0 ? "Unavailable" : "Progressing"
    }
    case "DaemonSet":
      return (obj.status?.numberReady ?? 0) >= (obj.status?.desiredNumberScheduled ?? 0) ? "Available" : "Progressing"
    case "Job": {
      if (parseApiVersion(obj.apiVersion).group !== "batch") break
      if (condition(obj, "Complete")?.status === "True") return "Complete"
      if (condition(obj, "Failed")?.status === "True") return "Failed"
      if (obj.spec?.suspend) return "Suspended"
      return "Running"
    }
    case "CronJob":
      if (parseApiVersion(obj.apiVersion).group !== "batch") break
      if (obj.spec?.suspend) return "Suspended"
      return obj.status?.active?.length ? "Running" : "Scheduled"
    case "ReplicaSet":
      return (obj.spec?.replicas ?? 0) === 0 ? "ScaledDown" : (obj.status?.readyReplicas ?? 0) >= obj.spec.replicas ? "Available" : "Progressing"
    case "Namespace":
    case "PersistentVolumeClaim":
    case "PersistentVolume":
      return obj.status?.phase
    case "Service":
      // Knative's has the same name, and conditions.
      if (parseApiVersion(obj.apiVersion).group !== "") break
      return obj.spec?.type
    case "Event":
      return obj.type
    case "Application":
      return obj.status?.health?.status
    case "Cluster":
      // The IDP's and CloudNativePG's clusters have a phase; others (GKE and EKS clusters under Crossplane) fall through.
      if (obj.status?.phase) return obj.status.phase
      break
    case "Order":
    case "Challenge":
      // cert-manager's ACME objects: pending, processing, valid, invalid, errored…
      if (parseApiVersion(obj.apiVersion).group === "acme.cert-manager.io") return obj.status?.state
      break
    case "SealedSecret": {
      if (parseApiVersion(obj.apiVersion).group !== "bitnami.com") break
      // Its one condition gives no reason, only a message. Until it is there for this generation, nothing was tried.
      const synced = condition(obj, "Synced")
      if (!synced || (obj.status?.observedGeneration ?? 0) < (obj.metadata.generation ?? 0)) return "Pending"
      if (synced.status === "True") return "Unsealed"
      if (synced.message?.includes("no key could decrypt")) return "UnsealFailed"
      return synced.message?.includes("not managed by SealedSecret") ? "SecretNotManaged" : "UpdateFailed"
    }
    case "Prometheus":
    case "Alertmanager": {
      if (parseApiVersion(obj.apiVersion).group !== "monitoring.coreos.com") break
      if (obj.spec?.paused) return "Paused"
      const reconciled = condition(obj, "Reconciled")
      if (reconciled?.status === "False") return reconciled.reason || "NotReconciled"
      // Available is True, Degraded (some replicas aren't ready) or False.
      const available = condition(obj, "Available")
      if (available) return available.status === "True" ? "Available" : available.reason || (available.status === "Degraded" ? "Degraded" : "Unavailable")
      break
    }
    case "PostgresCluster": {
      // Crunchy Data's PGO reports each instance set's replicas, and no phase or Ready condition.
      if (parseApiVersion(obj.apiVersion).group !== "postgres-operator.crunchydata.com") break
      if (obj.spec?.shutdown) return "Shutdown"
      const sets: { replicas?: number }[] = obj.spec?.instances ?? []
      const want = sets.reduce((n, s) => n + (s.replicas ?? 1), 0)
      const ready = ((obj.status?.instances ?? []) as { readyReplicas?: number }[]).reduce((n, s) => n + (s.readyReplicas ?? 0), 0)
      if (ready >= want) return "Ready"
      return ready === 0 ? "Unavailable" : "Progressing"
    }
    case "PGUpgrade": {
      if (parseApiVersion(obj.apiVersion).group !== "postgres-operator.crunchydata.com") break
      const succeeded = condition(obj, "Succeeded")
      if (succeeded?.status === "True") return "Succeeded"
      if (succeeded?.status === "False") return succeeded.reason || "Failed"
      const progressing = condition(obj, "Progressing")
      if (progressing?.status === "True") return "Progressing"
      return progressing?.reason || "Pending"
    }
    case "ServiceMonitor":
    case "PodMonitor":
    case "PrometheusRule":
    case "AlertmanagerConfig": {
      // Prometheus Operator reports which servers selected it and whether each accepted it.
      if (parseApiVersion(obj.apiVersion).group !== "monitoring.coreos.com") break
      const bindings: { conditions?: { type: string; status: string; reason?: string }[] }[] = obj.status?.bindings ?? []
      if (!bindings.length) return "NotSelected"
      const rejected = bindings.flatMap((b) => b.conditions ?? []).find((c) => c.type === "Accepted" && c.status !== "True")
      return rejected ? rejected.reason || "Rejected" : "Accepted"
    }
    case "Grafana":
      if (parseApiVersion(obj.apiVersion).group !== "grafana.integreatly.org") break
      if (obj.status?.stageStatus === "failed") return "Failed"
      return obj.status?.stage === "complete" && obj.status?.stageStatus === "success" ? "Ready" : obj.status?.stage ? "Progressing" : undefined
    case "VolumeSnapshot":
    case "VolumeSnapshotContent":
      if (parseApiVersion(obj.apiVersion).group !== "snapshot.storage.k8s.io") break
      if (obj.status?.error) return "Failed"
      return obj.status?.readyToUse ? "Ready" : "Pending"
    case "VerticalPodAutoscaler": {
      if (parseApiVersion(obj.apiVersion).group !== "autoscaling.k8s.io") break
      if (condition(obj, "ConfigUnsupported")?.status === "True") return "ConfigUnsupported"
      if (condition(obj, "NoPodsMatched")?.status === "True") return "NoPodsMatched"
      if (condition(obj, "RecommendationProvided")?.status !== "True") return "Pending"
      return condition(obj, "LowConfidence")?.status === "True" ? "LowConfidence" : "Provided"
    }
    case "Schedule":
      // Velero's stays Enabled while paused.
      if (parseApiVersion(obj.apiVersion).group !== "velero.io") break
      if (obj.spec?.paused && obj.status?.phase !== "FailedValidation") return "Paused"
      break
    case "ScaledObject":
    case "ScaledJob": {
      // KEDA: paused by annotation, then whether its triggers can be read, then whether they ask for replicas now.
      if (parseApiVersion(obj.apiVersion).group !== "keda.sh") break
      if (condition(obj, "Paused")?.status === "True") return "Paused"
      const ready = condition(obj, "Ready")
      if (ready?.status === "False") return ready.reason || "NotReady"
      if (condition(obj, "Fallback")?.status === "True") return "Fallback"
      if (ready?.status !== "True") return ready?.reason || "Pending"
      // With a fallback set, KEDA counts failed reads here and leaves Ready as it was: for good when it can't
      // even connect, which it doesn't count towards falling back.
      const health = Object.values((obj.status?.health ?? {}) as Record<string, { status?: string } | undefined>)
      if (health.some((h) => h?.status === "Failing")) return health.some((h) => h?.status === "Happy") ? "PartialTriggerError" : "TriggerError"
      const hpa = condition(obj, "HPAActive")
      if (hpa?.status === "False") return hpa.reason || "HPAMetricsUnavailable"
      return condition(obj, "Active")?.status === "True" ? "Active" : "Idle"
    }
    case "NodePool":
      // Karpenter's: one that is ready may still launch nodes that never join, which its Ready leaves out.
      if (parseApiVersion(obj.apiVersion).group !== "karpenter.sh") break
      if (condition(obj, "Ready")?.status === "True" && condition(obj, "NodeRegistrationHealthy")?.status === "False") return "NodesNotJoining"
      break
    case "NodeClaim": {
      // How far its node has come, or what keeps it from there. Unknown is Karpenter's word for "not yet".
      if (parseApiVersion(obj.apiVersion).group !== "karpenter.sh") break
      const steps = [["Launched", "Launching"], ["Registered", "Registering"], ["Initialized", "Initializing"]]
      for (const [type, doing] of steps) {
        const c = condition(obj, type)
        if (c?.status === "True") continue
        const waiting = !c?.reason || ["AwaitingReconciliation", "NodeNotFound", "NodeNotReady", "RegistrationHookPending"].includes(c.reason)
        return waiting ? doing : c.reason
      }
      return condition(obj, "Drifted")?.status === "True" ? "Drifted" : "Ready"
    }
    case "CloudEventSource":
    case "ClusterCloudEventSource": {
      if (parseApiVersion(obj.apiVersion).group !== "eventing.keda.sh") break
      const active = condition(obj, "Active")
      if (!active || active.status === "Unknown") return "Pending"
      return active.status === "True" ? "Active" : active.reason || "Failed"
    }
    case "ArtifactGenerator":
      // Flux suspends it by an annotation, read whatever its case: it has no `spec.suspend`.
      if (parseApiVersion(obj.apiVersion).group !== "source.extensions.fluxcd.io") break
      if (obj.metadata?.annotations?.["source.extensions.fluxcd.io/reconcile"]?.toLowerCase() === "disabled") return "Suspended"
      break
    case "PipelineRun":
    case "TaskRun": {
      if (parseApiVersion(obj.apiVersion).group !== "tekton.dev") break
      const succeeded = condition(obj, "Succeeded")
      return tektonRun({ Reason: succeeded?.reason, Succeeded: succeeded?.status })
    }
    case "Workflow": {
      if (parseApiVersion(obj.apiVersion).group !== "argoproj.io") break
      const phase = argoWorkflow({ Status: obj.status?.phase })
      if (phase !== "Running" && phase !== "Pending") return phase
      // Its phase stays Running while it is held: by itself whole, or at a step that waits to be told.
      const held = obj.spec?.suspend || Object.values((obj.status?.nodes ?? {}) as Record<string, { type?: string; phase?: string }>).some((n) => n.type === "Suspend" && n.phase === "Running")
      return held ? "Suspended" : phase
    }
    case "CronWorkflow":
      if (obj.spec?.suspend) return "Suspended"
      // Why it can't start any: its spec, or what creating one answered.
      for (const type of ["SpecError", "SubmissionError"]) if (condition(obj, type)?.status === "True") return type
      // Its stop strategy ended it.
      if (obj.status?.phase === "Stopped") return "Stopped"
      return obj.status?.active?.length ? "Running" : "Scheduled"
    case "TigeraStatus":
      // The Tigera operator's components: Degraded says more than Available.
      if (condition(obj, "Degraded")?.status === "True") return "Degraded"
      if (condition(obj, "Available")?.status === "True") return "Available"
      return condition(obj, "Progressing")?.status === "True" ? "Progressing" : "Unavailable"
    case "IPPool":
      if (parseApiVersion(obj.apiVersion).group !== "projectcalico.org") break
      return obj.spec?.disabled ? "Disabled" : "Active"
    case "CiliumNetworkPolicy":
    case "CiliumClusterwideNetworkPolicy": {
      const v = condition(obj, "Valid")
      if (v) return v.status === "True" ? "Valid" : "Invalid"
      break
    }
    case "CiliumEndpoint":
      // ready, waiting-for-identity, regenerating, not-ready, disconnected…
      if (typeof obj.status?.state === "string") return obj.status.state
      break
    case "CiliumLoadBalancerIPPool":
      if (obj.spec?.disabled) return "Disabled"
      return condition(obj, "cilium.io/PoolConflict")?.status === "True" ? "Conflict" : "Available"
    case "PolicyReport":
    case "ClusterPolicyReport": {
      // The worst result across the resource's rules.
      const s = obj.summary ?? {}
      return s.fail ? "Fail" : s.error ? "Error" : s.warn ? "Warn" : "Pass"
    }
    case "OpenTelemetryCollector": {
      if (parseApiVersion(obj.apiVersion).group !== "opentelemetry.io") break
      if (obj.spec?.managementState === "unmanaged") return "Unmanaged"
      const applied = condition(obj, "Ready")
      if (!applied) return "Pending"
      // It is about the operator applying it: true of one whose pods never start, which only the count of them says.
      if (applied.status !== "True") return applied.reason || "NotReady"
      if (obj.spec?.mode === "sidecar") return "Ready"
      const [ready = 0, wanted = 0] = String(obj.status?.scale?.statusReplicas ?? "").split("/").map(Number)
      if (obj.spec?.mode === "daemonset") return ready >= wanted ? "Available" : ready ? "Progressing" : "Unavailable"
      if (obj.spec?.replicas === 0 && !wanted) return "ScaledDown"
      // 0/0 is of one that wants pods and can't create any.
      return !ready ? "Unavailable" : ready >= wanted ? "Available" : "Progressing"
    }
    case "IPAddressPool": {
      if (parseApiVersion(obj.apiVersion).group !== "metallb.io" || !obj.status) break
      // Full when either family it has addresses of has none left.
      const family = (f: string) => ({ used: Number(obj.status?.[`assigned${f}`] ?? 0), free: Number(obj.status?.[`available${f}`] ?? 0) })
      return [family("IPv4"), family("IPv6")].some((f) => f.used > 0 && f.free === 0) ? "Full" : "Available"
    }
    case "Revision":
      // Knative's: ready with nothing running is one no request has come to for a while, or none is sent to.
      if (parseApiVersion(obj.apiVersion).group !== "serving.knative.dev") break
      if (condition(obj, "Ready")?.status === "True" && condition(obj, "Active")?.status === "False") return "ScaledToZero"
      break
    case "ConstraintTemplate":
      if (parseApiVersion(obj.apiVersion).group !== "templates.gatekeeper.sh") break
      // Each of Gatekeeper's pods compiles it: one that couldn't says why, though its kind may be there from before.
      if (gatekeeperErrors(obj)) return "Error"
      return obj.status?.created ? "Ready" : "Pending"
  }
  // Gatekeeper's constraints, whatever kind their templates gave them: what the last audit found.
  if (parseApiVersion(obj.apiVersion).group === "constraints.gatekeeper.sh") {
    if (gatekeeperErrors(obj)) return "Error"
    if (!obj.status?.auditTimestamp) return "Pending"
    return obj.status.totalViolations ? "Violated" : "Compliant"
  }
  // Istio writes what istiod's analysis finds: the worst level of its messages.
  if (parseApiVersion(obj.apiVersion).group.endsWith("istio.io") && Array.isArray(obj.status?.validationMessages)) {
    const levels: string[] = obj.status.validationMessages.map((m: { level?: string }) => m.level ?? "")
    if (levels.includes("Error")) return "Error"
    if (levels.includes("Warning")) return "Warning"
  }
  // grafana-operator: whether it could apply the object to every Grafana instance it selects.
  if (parseApiVersion(obj.apiVersion).group === "grafana.integreatly.org") {
    if (condition(obj, "NoMatchingInstance")?.status === "True") return "NoMatchingInstance"
    const synced = obj.status?.conditions?.find((c: { type: string }) => c.type.endsWith("Synchronized"))
    if (synced) return synced.status === "True" ? "Synchronized" : (synced.reason ?? "NotSynchronized")
  }
  if (typeof obj.status?.phase === "string") return obj.status.phase
  if (typeof obj.status?.health?.status === "string") return obj.status.health.status
  // `spec.suspend` is the convention for "stop reconciling" (CronJobs, Flux objects).
  if (obj.spec?.suspend === true) return "Suspended"
  // Crossplane: a resource that can't be reconciled says why before whether it's ready.
  const synced = condition(obj, "Synced")
  if (synced?.status === "False") return synced.reason ?? "NotSynced"
  // A composite resource's own conditions (set by its composition's functions) can say a resource
  // it composed is failing, which its Ready, meaning only that they all exist, doesn't.
  if (obj.spec?.crossplane) {
    const failing = obj.status?.conditions?.find((c: { type: string; status: string }) => c.type !== "Ready" && c.status === "False")
    if (failing) return failing.reason ?? failing.type
  }
  const ready = condition(obj, "Ready")
  // Karpenter sums its other conditions up in Ready, whose reason then only says that one of them fails: that one's says why.
  if (ready?.reason === "UnhealthyDependents") {
    const failing = obj.status?.conditions?.find((c: { type: string; status: string }) => c.type !== "Ready" && c.status === "False" && obj.status.conditions.some((r: { type: string; message?: string }) => r.type === "Ready" && r.message?.includes(`${c.type}=`)))
    // A pool repeats its class's reason, which may be this same one: then which of its conditions fails says more.
    if (failing?.reason === "UnhealthyDependents") return failing.type.replace(/Ready$/, "NotReady")
    return failing?.reason ?? "NotReady"
  }
  // Knative: neither yet, while it works on it.
  if (ready?.status === "Unknown" && parseApiVersion(obj.apiVersion).group.endsWith("knative.dev")) return "Progressing"
  if (ready?.reason === "ReconcilingDependents" || ready?.reason === "AwaitingReconciliation") return "Pending"
  if (ready) return ready.status === "True" ? "Ready" : (ready.reason ?? "NotReady")
  // Crossplane packages report Installed and Healthy; XRDs and CRDs, Established.
  const healthy = condition(obj, "Healthy")
  if (healthy && condition(obj, "Installed")) {
    if (condition(obj, "Installed")?.status !== "True") return condition(obj, "Installed")?.reason ?? "NotInstalled"
    return healthy.status === "True" ? "Healthy" : (healthy.reason ?? "Unhealthy")
  }
  const established = condition(obj, "Established")
  if (established) return established.status === "True" ? "Established" : (established.reason ?? "NotEstablished")
  return undefined
}

export function formatAge(timestamp: string | undefined, now = Date.now()): string {
  if (!timestamp) return "-"
  const s = Math.max(0, Math.floor((now - new Date(timestamp).getTime()) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return h < 10 && m % 60 ? `${h}h${m % 60}m` : `${h}h`
  const d = Math.floor(h / 24)
  return d < 365 ? `${d}d` : `${Math.floor(d / 365)}y`
}

/** How long `ms` is, as kubectl prints a Job's duration: "48s", "3m20s", "1h5m". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const parts = (big: number, unit: string, small: number, sub: string) => `${big}${unit}${small ? `${small}${sub}` : ""}`
  if (s < 120) return `${s}s`
  if (s < 3600) return parts(Math.floor(s / 60), "m", s < 600 ? s % 60 : 0, "s")
  if (s < 86_400) return parts(Math.floor(s / 3600), "h", Math.floor((s % 3600) / 60), "m")
  return parts(Math.floor(s / 86_400), "d", Math.floor((s % 86_400) / 3600), "h")
}

export function matchesLabelSelector(labels: Record<string, string> | undefined, selector: string | undefined): boolean {
  if (!selector) return true
  return selector
    // Not at the commas between the values of a set.
    .split(/,(?![^(]*\))/)
    .map((s) => s.trim())
    .filter(Boolean)
    .every((term) => {
      const set = /^(\S+)\s+(in|notin)\s*\(([^)]*)\)$/.exec(term)
      if (set) return set[3].split(",").some((v) => labels?.[set[1]] === v.trim()) === (set[2] === "in")
      const neq = term.split("!=")
      if (neq.length === 2) return labels?.[neq[0].trim()] !== neq[1].trim()
      const eq = term.split("=")
      // Like the API server, `key=` matches only an empty value, not a missing label.
      if (eq.length === 2) return labels?.[eq[0].trim()] === eq[1].trim()
      if (term.startsWith("!")) return labels?.[term.slice(1).trim()] === undefined
      return labels?.[term] !== undefined
    })
}

export function selectorToString(matchLabels: Record<string, string> | undefined): string {
  return Object.entries(matchLabels ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join(",")
}
