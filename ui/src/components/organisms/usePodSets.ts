import { useDiscovery, useResourceLists } from "@/api/hooks"
import { IDP_GROUP, type TopologySpec } from "@/api/idp"
import type { ClusterObject, K8sObject, ListQuery, ObjectRef, OwnerReference } from "@/api/types"
import { parseApiVersion, selectorToString } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { renderTopology } from "@/lib/topology"

export const containersOf = (pod: K8sObject): string[] => pod.spec?.containers?.map((c: { name: string }) => c.name) ?? []
/** Those that run before them, sidecars included: they have logs too. */
export const initContainersOf = (pod: K8sObject): string[] => pod.spec?.initContainers?.map((c: { name: string }) => c.name) ?? []
const statusOf = (pod: K8sObject, container: string | undefined) => [...(pod.status?.containerStatuses ?? []), ...(pod.status?.initContainerStatuses ?? [])].find((c: { name: string }) => c.name === container)
export const waitingOf = (pod: K8sObject, container: string | undefined) => statusOf(pod, container)?.state?.waiting
/**
 * How a container's run before its last restart ended, and its restarts: undefined where it has had none,
 * and while it waits to start again (CrashLoopBackOff), when its current log is that same run's.
 */
export const previousRunOf = (pod: K8sObject, container: string | undefined): { reason: string; restarts: number } | undefined => {
  const status = statusOf(pod, container)
  const ended = status?.lastState?.terminated
  return ended && status.restartCount && !status.state?.waiting ? { reason: `${ended.reason ?? "Terminated"} (${ended.exitCode})`, restarts: status.restartCount } : undefined
}
/** The container kubectl picks when none is named: the one the pod's annotation says, else its first. */
export const defaultContainer = (pod: K8sObject): string | undefined => {
  const named = pod.metadata.annotations?.["kubectl.kubernetes.io/default-container"]
  const containers = containersOf(pod)
  return named && containers.includes(named) ? named : containers[0]
}
/** The container of these pods to show first: one that ended in an error (the pod's default, if it did), else the default of the first. */
export const startContainer = (pods: K8sObject[]): string | undefined => {
  for (const p of pods) {
    const failed = containersOf(p).filter((c) => p.status?.containerStatuses?.find((s: { name: string }) => s.name === c)?.state?.terminated?.exitCode)
    if (failed.length) return failed.find((c) => c === defaultContainer(p)) ?? failed[0]
  }
  return pods[0] && defaultContainer(pods[0])
}
export const hasFailed = (pods: K8sObject[]) => pods.some((p) => p.status?.phase === "Failed")
export const podRef = (p: ClusterObject): ObjectRef => ({ cluster: p.$cluster, group: "", version: "v1", resource: "pods", namespace: p.metadata.namespace, name: p.metadata.name })

/** Pods run from one template: those of one workload, or those a resource runs itself. */
export interface PodGroup {
  key: string
  kind: string
  name: string
  pods: ClusterObject[]
}

export interface PodSets {
  /** Whether the object runs pods at all; without, it has no Logs tab. */
  applies: boolean
  loading: boolean
  error: unknown
  /** Never mixes templates: a Service over a Deployment and its canary gives two groups. */
  groups: PodGroup[]
}

/** Where an object's pods are, and what else to list to group them (or, `byOwner`, to find them). */
interface Source {
  pods: ListQuery
  owners: ListQuery[]
  /** Pods are those whose owner chain reaches the object. */
  byOwner: boolean
  /** Has a Logs tab even with no pods running, e.g. a Deployment scaled to zero. */
  always: boolean
}

/** Kinds whose selector picks exactly the pods they run. */
const WORKLOADS = new Set(["apps/Deployment", "apps/ReplicaSet", "apps/StatefulSet", "apps/DaemonSet", "batch/Job"])

const list = (cluster: string, group: string, resource: string, extra: Partial<ListQuery> = {}): ListQuery => ({ cluster, group, version: "v1", resource, ...extra })

const KUSTOMIZE = "kustomize.toolkit.fluxcd.io"
const HELM = "helm.toolkit.fluxcd.io"
/** Flux labels each object it applies with the Kustomization or HelmRelease behind it: `<group>/name`, `<group>/namespace`. */
const FLUX_APPLIERS = new Set([`${KUSTOMIZE}/Kustomization`, `${HELM}/HelmRelease`])
const FLUX_WORKLOADS = ["deployments", "statefulsets", "daemonsets"]

/**
 * The workloads Flux applied for `obj`, found by its origin labels in any
 * namespace (a HelmRelease's targetNamespace, a Kustomization's anywhere).
 * Helm sets no owner references and the labels stop short of pod templates,
 * so each workload's pods are then found by its own selector.
 */
function fluxWorkloadsOf(obj: ClusterObject): ListQuery[] | null {
  const { group } = parseApiVersion(obj.apiVersion)
  if (!FLUX_APPLIERS.has(`${group}/${obj.kind}`)) return null
  const labelSelector = `${group}/name=${obj.metadata.name},${group}/namespace=${obj.metadata.namespace}`
  return FLUX_WORKLOADS.map((r) => list(obj.$cluster, "apps", r, { labelSelector }))
}

function sourceOf(obj: ClusterObject, topology: TopologySpec | undefined): Source | null {
  const c = obj.$cluster
  const ns = obj.metadata.namespace
  const { group } = parseApiVersion(obj.apiVersion)
  if (FLUX_APPLIERS.has(`${group}/${obj.kind}`)) return null
  if (WORKLOADS.has(`${group}/${obj.kind}`)) {
    const labelSelector = selectorToString(obj.spec?.selector?.matchLabels)
    return labelSelector ? { pods: list(c, "", "pods", { namespace: ns, labelSelector }), owners: [], byOwner: false, always: true } : null
  }
  // A selector can span workloads; their ReplicaSets tell which Deployment each pod belongs to.
  if (group === "" && obj.kind === "Service") {
    const labelSelector = selectorToString(obj.spec?.selector)
    if (!labelSelector) return null
    return { pods: list(c, "", "pods", { namespace: ns, labelSelector }), owners: [list(c, "apps", "replicasets", { namespace: ns, labelSelector })], byOwner: false, always: true }
  }
  // Crossplane runs each package revision as a Deployment it labels with the package's name.
  if (group === "pkg.crossplane.io" && (obj.kind === "Provider" || obj.kind === "Function")) {
    const labelSelector = `pkg.crossplane.io/${obj.kind.toLowerCase()}=${obj.metadata.name}`
    return { pods: list(c, "", "pods", { labelSelector }), owners: [list(c, "apps", "replicasets", { labelSelector })], byOwner: false, always: true }
  }
  // Its view names the pods it runs (`topology.pods`): those, also where the owner chain passes a kind not
  // listed below (an XR's composed CNPG Cluster, whose pods it owns directly).
  const declared = ns ? renderTopology(topology?.pods, obj) : undefined
  if (declared) return { pods: list(c, "", "pods", { namespace: ns, labelSelector: declared }), owners: [], byOwner: false, always: false }
  // Any other resource (an operator's CR, a Crossplane XR, a CronJob) runs the pods its owner references lead back from.
  if (ns && group !== "" && group !== IDP_GROUP) {
    return {
      pods: list(c, "", "pods", { namespace: ns }),
      owners: [
        list(c, "apps", "replicasets", { namespace: ns }),
        list(c, "apps", "deployments", { namespace: ns }),
        list(c, "apps", "statefulsets", { namespace: ns }),
        list(c, "apps", "daemonsets", { namespace: ns }),
        list(c, "batch", "jobs", { namespace: ns }),
      ],
      byOwner: true,
      always: false,
    }
  }
  return null
}

/**
 * One group per workload Flux applied, with the pods its selector picks. Null for anything Flux doesn't apply with.
 * A Kustomization's include those of the HelmReleases it applied, whose charts' workloads carry the release's
 * labels, not its own: listed once for every release, by the label's presence, and matched to them here.
 */
function useFluxPodSets(obj: ClusterObject | undefined): PodSets | null {
  const workloadQueries = obj ? fluxWorkloadsOf(obj) : null
  const kustomization = !!obj && obj.kind === "Kustomization" && parseApiVersion(obj.apiVersion).group === KUSTOMIZE
  const discovery = useDiscovery(kustomization ? obj.$cluster : undefined)
  const releaseType = discovery.data?.find((t) => t.group === HELM && t.kind === "HelmRelease")
  const releaseLists = useResourceLists(
    kustomization && releaseType
      ? [list(obj.$cluster, HELM, releaseType.resource, { version: releaseType.version, labelSelector: `${KUSTOMIZE}/name=${obj.metadata.name},${KUSTOMIZE}/namespace=${obj.metadata.namespace}` })]
      : [],
  )
  const releases = new Set(releaseLists.flatMap((r) => r.data?.items ?? []).map((hr) => `${hr.metadata.namespace}/${hr.metadata.name}`))
  const releasedLists = useResourceLists(obj && releases.size ? FLUX_WORKLOADS.map((r) => list(obj.$cluster, "apps", r, { labelSelector: `${HELM}/name` })) : [])
  const released = releasedLists.flatMap((r) => r.data?.items ?? []).filter((w) => releases.has(`${w.metadata.labels?.[`${HELM}/namespace`]}/${w.metadata.labels?.[`${HELM}/name`]}`))
  const workloadLists = useResourceLists(workloadQueries ?? [])
  const seen = new Set<string>()
  const workloads = [...workloadLists.flatMap((r) => r.data?.items ?? []), ...released].filter((w) => {
    const key = w.metadata.uid ?? `${w.metadata.namespace}/${w.kind}/${w.metadata.name}`
    if (seen.has(key) || !selectorToString(w.spec?.selector?.matchLabels)) return false
    seen.add(key)
    return true
  })
  const podLists = useResourceLists(
    workloads.map((w) => list(w.$cluster, "", "pods", { namespace: w.metadata.namespace, labelSelector: selectorToString(w.spec.selector.matchLabels) })),
  )
  if (!workloadQueries) return null
  const groups = workloads
    .map((w, i): PodGroup => ({
      key: w.metadata.uid ?? `${w.metadata.namespace}/${w.kind}/${w.metadata.name}`,
      kind: w.kind,
      name: w.metadata.name,
      pods: [...(podLists[i]?.data?.items ?? [])].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const loading = (kustomization && discovery.isPending) || [...workloadLists, ...releaseLists, ...releasedLists, ...podLists].some((r) => r.isPending)
  // The releases' own workloads are an addition: one the user may not list is left out quietly.
  const error = workloadLists.find((r) => r.error)?.error ?? podLists.find((r) => r.error)?.error ?? undefined
  return { applies: groups.length > 0, loading, error, groups }
}

function controllerOf(o: K8sObject): OwnerReference | undefined {
  const refs = o.metadata.ownerReferences ?? []
  return refs.find((r) => r.controller) ?? refs[0]
}

function descendsFrom(o: K8sObject, uid: string, byUid: Map<string, K8sObject>, depth = 0): boolean {
  return (o.metadata.ownerReferences ?? []).some((r) => {
    if (r.uid === uid) return true
    const parent = byUid.get(r.uid)
    return !!parent && depth < 4 && descendsFrom(parent, uid, byUid, depth + 1)
  })
}

/** The workload a pod belongs to: its controller, seen through a ReplicaSet to its Deployment and a Job to its CronJob. */
function workloadOf(pod: K8sObject, byUid: Map<string, K8sObject>): Pick<PodGroup, "key" | "kind" | "name"> {
  const ref = controllerOf(pod)
  if (!ref) return { key: pod.metadata.uid ?? pod.metadata.name, kind: "Pod", name: pod.metadata.name }
  const parent = byUid.get(ref.uid)
  const up = parent && controllerOf(parent)
  if (up && ((ref.kind === "ReplicaSet" && up.kind === "Deployment") || (ref.kind === "Job" && up.kind === "CronJob"))) return { key: up.uid, kind: up.kind, name: up.name }
  return { key: ref.uid, kind: ref.kind, name: ref.name }
}

/** What a pod runs of its object, by the path its view says; without the object's own name before it, which every one has. */
function stepOf(pod: K8sObject, obj: K8sObject, { by, kind }: NonNullable<TopologySpec["podGroups"]>): Pick<PodGroup, "key" | "kind" | "name"> | undefined {
  const value = getPath(pod, by)
  if (typeof value !== "string" || !value) return undefined
  const own = value.startsWith(obj.metadata.name) ? value.slice(obj.metadata.name.length).replace(/^\./, "") : value
  return { key: value, kind, name: own || value }
}

/** The pods an object runs, one group per template, for its Logs tab; `topology` is its view's. */
export function usePodSets(obj: ClusterObject | undefined, topology?: TopologySpec): PodSets {
  const source = obj ? sourceOf(obj, topology) : null
  const results = useResourceLists(source ? [source.pods, ...source.owners] : [])
  const flux = useFluxPodSets(obj)
  if (flux) return flux
  if (!obj || !source) return { applies: false, loading: false, error: undefined, groups: [] }
  const [pods, ...owners] = results
  const byUid = new Map<string, K8sObject>()
  for (const r of owners) for (const o of r.data?.items ?? []) if (o.metadata.uid) byUid.set(o.metadata.uid, o)

  let items = pods.data?.items ?? []
  if (source.byOwner) items = items.filter((p) => descendsFrom(p, obj.metadata.uid!, byUid))
  // A workload is its own single group, whatever owns its pods.
  const single = !source.byOwner && !source.owners.length
  const groups = new Map<string, PodGroup>()
  for (const pod of items) {
    // Pods of objects of its own type's group beneath it (a Tekton PipelineRun's TaskRuns) are each of those: they run different things.
    const ref = controllerOf(pod)
    const beneath = !!ref && ref.uid !== obj.metadata.uid && parseApiVersion(ref.apiVersion).group === parseApiVersion(obj.apiVersion).group && !WORKLOADS.has(`${parseApiVersion(ref.apiVersion).group}/${ref.kind}`)
    const step = topology?.podGroups && stepOf(pod, obj, topology.podGroups)
    const w = step ?? (single && !beneath ? { key: obj.metadata.uid ?? obj.metadata.name, kind: obj.kind, name: obj.metadata.name } : workloadOf(pod, byUid))
    const g = groups.get(w.key) ?? { ...w, pods: [] }
    g.pods.push(pod)
    groups.set(w.key, g)
  }
  const begun = (g: PodGroup) => g.pods.map((p) => p.metadata.creationTimestamp ?? "").sort()[0]
  const sorted = [...groups.values()].sort((a, b) => (topology?.podGroups && begun(a).localeCompare(begun(b))) || a.name.localeCompare(b.name))
  for (const g of sorted) g.pods.sort((a, b) => a.metadata.name.localeCompare(b.metadata.name))

  const loading = results.some((r) => r.isPending)
  return { applies: source.always || sorted.length > 0, loading, error: pods.error ?? undefined, groups: sorted }
}

/**
 * Every pod in a Namespace, as one group, for what they use: the list its
 * Pods screen shares. Empty for anything else; a namespace has no Logs tab.
 */
export function useNamespacePods(obj: ClusterObject | undefined): PodGroup[] {
  const ns = obj?.kind === "Namespace" && parseApiVersion(obj.apiVersion).group === "" ? obj.metadata.name : undefined
  const [pods] = useResourceLists(obj && ns ? [list(obj.$cluster, "", "pods", { namespace: ns })] : [])
  if (!obj || !ns) return []
  return [{ key: obj.metadata.uid ?? ns, kind: "Namespace", name: ns, pods: [...(pods?.data?.items ?? [])].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name)) }]
}
