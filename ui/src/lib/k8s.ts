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

function condition(obj: K8sObject, type: string): { status?: string; reason?: string } | undefined {
  return obj.status?.conditions?.find((c: { type: string }) => c.type === type)
}

/**
 * The one-word status kubectl would print. Known kinds get kubectl's logic;
 * custom resources fall back to common conventions (phase, health, Ready).
 */
export function displayStatus(obj: K8sObject | undefined): string | undefined {
  if (!obj?.kind) return undefined
  if (obj.metadata?.deletionTimestamp) return "Terminating"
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
  if (!timestamp) return "—"
  const s = Math.max(0, Math.floor((now - new Date(timestamp).getTime()) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return h < 10 && m % 60 ? `${h}h${m % 60}m` : `${h}h`
  const d = Math.floor(h / 24)
  return d < 365 ? `${d}d` : `${Math.floor(d / 365)}y`
}

export function matchesLabelSelector(labels: Record<string, string> | undefined, selector: string | undefined): boolean {
  if (!selector) return true
  return selector
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .every((term) => {
      const neq = term.split("!=")
      if (neq.length === 2) return labels?.[neq[0].trim()] !== neq[1].trim()
      const eq = term.split("=")
      // Like the API server, `key=` matches only an empty value, not a missing label.
      if (eq.length === 2) return labels?.[eq[0].trim()] === eq[1].trim()
      return labels?.[term] !== undefined
    })
}

export function selectorToString(matchLabels: Record<string, string> | undefined): string {
  return Object.entries(matchLabels ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join(",")
}
