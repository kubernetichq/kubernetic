// The tables the API server prints its types in, for `kubectl get`: the
// columns Kubernetes defines for its own types (those with a priority are
// `-o wide`'s) and each row's cells, as its printers compute them; a CRD's are
// its additional printer columns. Durations are printed as of the moment the
// row is, as the server's are: they don't count on.

/* eslint-disable @typescript-eslint/no-explicit-any */

import type { K8sObject, ResourceType, TableColumn } from "../types"
import { jsonPathToPath } from "@/lib/columns"
import { displayStatus, formatAge } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { METRICS_GROUP } from "./registry"

type Cell = (o: K8sObject) => unknown
/** A column and what its cell reads. */
type Printed = [column: TableColumn, cell: Cell]

const NONE = "<none>"
const NAME: Printed = [{ name: "Name", type: "string", format: "name", description: "Name must be unique within a namespace." }, (o) => o.metadata.name]
const AGE: Printed = [
  { name: "Age", type: "string", description: "CreationTimestamp is a timestamp representing the server time when this object was created." },
  (o) => formatAge(o.metadata.creationTimestamp),
]

const col = (name: string, cell: Cell, description?: string, type = "string"): Printed => [{ name, type, ...(description ? { description } : {}) }, cell]
const int = (name: string, cell: Cell, description?: string) => col(name, cell, description, "integer")
/** A column `kubectl get` shows with `-o wide` only. */
const wide = ([c, cell]: Printed): Printed => [{ ...c, priority: 1 }, cell]

const list = (values: unknown[] | undefined) => (values?.length ? values.join(",") : NONE)
const labels = (m: Record<string, string> | undefined) => list(Object.entries(m ?? {}).map(([k, v]) => `${k}=${v}`))
const since = (t: string | undefined) => (t ? formatAge(t) : NONE)
const ACCESS_MODES: Record<string, string> = { ReadWriteOnce: "RWO", ReadOnlyMany: "ROX", ReadWriteMany: "RWX", ReadWriteOncePod: "RWOP" }
const accessModes = (modes: string[] | undefined) => list(modes?.map((m) => ACCESS_MODES[m] ?? m))

/** Containers, Images and Selector: what `-o wide` adds to everything with a pod template. */
const podTemplate = (template: (o: K8sObject) => any, selector = true): Printed[] => [
  wide(col("Containers", (o) => list(template(o)?.spec?.containers?.map((c: any) => c.name)), "Names of each container in the template.")),
  wide(col("Images", (o) => list(template(o)?.spec?.containers?.map((c: any) => c.image)), "Images referenced by each container in the template.")),
  ...(selector ? [wide(col("Selector", (o) => labels(o.spec?.selector?.matchLabels), "Label selector for pods. Existing pods that are selected by this will be the ones affected."))] : []),
]

function restarts(o: K8sObject): string {
  const statuses: any[] = o.status?.containerStatuses ?? []
  const count = statuses.reduce((n, s) => n + (s.restartCount ?? 0), 0)
  const last = statuses.map((s) => s.lastState?.terminated?.finishedAt).filter(Boolean).sort().pop()
  return count && last ? `${count} (${formatAge(last)} ago)` : String(count)
}

function ports(o: K8sObject): string {
  return list(o.spec?.ports?.map((p: any) => `${p.port}${p.nodePort ? `:${p.nodePort}` : ""}/${p.protocol ?? "TCP"}`))
}

function externalIP(o: K8sObject): string {
  if (o.spec?.type === "ExternalName") return o.spec.externalName ?? NONE
  const ingress: any[] = o.status?.loadBalancer?.ingress ?? []
  if (ingress.length) return ingress.map((i) => i.ip ?? i.hostname).join(",")
  return o.spec?.type === "LoadBalancer" ? "<pending>" : list(o.spec?.externalIPs)
}

function nodeStatus(o: K8sObject): string {
  const ready = o.status?.conditions?.find((c: any) => c.type === "Ready")?.status === "True"
  return `${ready ? "Ready" : "NotReady"}${o.spec?.unschedulable ? ",SchedulingDisabled" : ""}`
}

const ROLE = "node-role.kubernetes.io/"
const nodeRoles = (o: K8sObject) => list(Object.keys(o.metadata.labels ?? {}).filter((k) => k.startsWith(ROLE)).map((k) => k.slice(ROLE.length)))
const nodeAddress = (type: string) => (o: K8sObject) => o.status?.addresses?.find((a: any) => a.type === type)?.address ?? NONE

function jobStatus(o: K8sObject): string {
  const is = (type: string) => o.status?.conditions?.some((c: any) => c.type === type && c.status === "True")
  return is("Complete") ? "Complete" : is("Failed") ? "Failed" : o.spec?.suspend ? "Suspended" : "Running"
}

/** How long a Job ran, or has been running. */
function jobDuration(o: K8sObject): string {
  const start = o.status?.startTime
  if (!start) return ""
  return formatAge(start, o.status?.completionTime ? new Date(o.status.completionTime).getTime() : Date.now())
}

/** A quota's `used/hard` of each resource it names: its requests, or its limits. */
const quota = (limits: boolean) => (o: K8sObject) =>
  Object.keys(o.status?.hard ?? {})
    .filter((k) => k.startsWith("limits.") === limits)
    .sort()
    .map((k) => `${k}: ${o.status?.used?.[k] ?? 0}/${o.status.hard[k]}`)
    .join(", ")

function hpaTargets(o: K8sObject): string {
  const current: any[] = o.status?.currentMetrics ?? []
  return list(
    (o.spec?.metrics ?? []).map((m: any, i: number) => {
      // One served from outside the cluster (KEDA's): the average each replica takes, of what it may.
      if (m.type === "External") return `${current[i]?.external?.current?.averageValue ?? "<unknown>"}/${m.external?.target?.averageValue ?? ""} (avg)`
      const target = m.resource?.target
      const now = current[i]?.resource?.current
      const what = `${m.resource?.name ?? m.type}: `
      return target?.averageUtilization !== undefined ? `${what}${now?.averageUtilization ?? "<unknown>"}%/${target.averageUtilization}%` : `${what}${now?.averageValue ?? "<unknown>"}/${target?.averageValue ?? target?.value ?? ""}`
    }),
  )
}

const subjects = (kind: string) => (o: K8sObject) => (o.subjects ?? []).filter((s: any) => s.kind === kind).map((s: any) => (kind === "ServiceAccount" ? `${s.namespace}/${s.name}` : s.name)).join(", ")

const CREATED_AT: Printed = col("Created At", (o) => o.metadata.creationTimestamp, "CreationTimestamp is a timestamp representing the server time when this object was created.")

/** Kubernetes' own printers, by `resource.group` (the core group's by resource alone), without the name they all start with. */
const PRINTERS: Record<string, Printed[]> = {
  pods: [
    col("Ready", (o) => `${(o.status?.containerStatuses ?? []).filter((s: any) => s.ready).length}/${o.spec?.containers?.length ?? 0}`, "The aggregate readiness state of this pod for accepting traffic."),
    col("Status", (o) => displayStatus(o) ?? "Unknown", "The aggregate status of the containers in this pod."),
    col("Restarts", restarts, "The number of times the containers in this pod have been restarted and when the last container in this pod has restarted."),
    AGE,
    wide(col("IP", (o) => o.status?.podIP ?? NONE, "podIP address allocated to the pod. Routable at least within the cluster. Empty if not yet allocated.")),
    wide(col("Node", (o) => o.spec?.nodeName ?? NONE, "NodeName indicates in which node this pod is scheduled.")),
    wide(col("Nominated Node", (o) => o.status?.nominatedNodeName ?? NONE, "nominatedNodeName is set only when this pod preempts other pods on the node, but it cannot be scheduled right away as preemption victims receive their graceful termination periods.")),
    wide(col("Readiness Gates", (o) => (o.spec?.readinessGates?.length ? `${o.spec.readinessGates.length}/${o.spec.readinessGates.length}` : NONE), "If specified, all readiness gates will be evaluated for pod readiness.")),
  ],
  services: [
    col("Type", (o) => o.spec?.type ?? "ClusterIP", "type determines how the Service is exposed. Defaults to ClusterIP."),
    col("Cluster-IP", (o) => o.spec?.clusterIP ?? NONE, "clusterIP is the IP address of the service and is usually assigned randomly."),
    col("External-IP", externalIP, "externalIPs is a list of IP addresses for which nodes in the cluster will also accept traffic for this service."),
    col("Port(s)", ports, "The list of ports that are exposed by this service."),
    AGE,
    wide(col("Selector", (o) => labels(o.spec?.selector), "Route service traffic to pods with label keys and values matching this selector.")),
  ],
  configmaps: [int("Data", (o) => Object.keys(o.data ?? {}).length + Object.keys(o.binaryData ?? {}).length, "Data contains the configuration data."), AGE],
  secrets: [col("Type", (o) => o.type ?? "Opaque", "Used to facilitate programmatic handling of secret data."), int("Data", (o) => Object.keys(o.data ?? {}).length, "Data contains the secret data."), AGE],
  namespaces: [col("Status", (o) => o.status?.phase ?? "Active", "The status of the namespace"), AGE],
  nodes: [
    col("Status", nodeStatus, "The status of the node"),
    col("Roles", nodeRoles, "The roles of the node"),
    AGE,
    col("Version", (o) => o.status?.nodeInfo?.kubeletVersion ?? "", "Kubelet Version reported by the node."),
    wide(col("Internal-IP", nodeAddress("InternalIP"), "List of addresses reachable to the node.")),
    wide(col("External-IP", nodeAddress("ExternalIP"), "List of addresses reachable to the node.")),
    wide(col("OS-Image", (o) => o.status?.nodeInfo?.osImage ?? "<unknown>", "OS Image reported by the node from /etc/os-release.")),
    wide(col("Kernel-Version", (o) => o.status?.nodeInfo?.kernelVersion ?? "<unknown>", "Kernel Version reported by the node from 'uname -r'.")),
    wide(col("Container-Runtime", (o) => o.status?.nodeInfo?.containerRuntimeVersion ?? "<unknown>", "ContainerRuntime Version reported by the node through runtime remote API.")),
  ],
  persistentvolumeclaims: [
    col("Status", (o) => o.status?.phase ?? "Pending", "phase represents the current phase of PersistentVolumeClaim."),
    col("Volume", (o) => o.spec?.volumeName ?? "", "volumeName is the binding reference to the PersistentVolume backing this claim."),
    col("Capacity", (o) => o.status?.capacity?.storage ?? "", "capacity represents the actual resources of the underlying volume."),
    col("Access Modes", (o) => accessModes(o.status?.accessModes ?? o.spec?.accessModes), "accessModes contains the actual access modes the volume backing the PVC has."),
    col("StorageClass", (o) => o.spec?.storageClassName ?? "", "storageClassName is the name of the StorageClass required by the claim."),
    col("VolumeAttributesClass", (o) => o.spec?.volumeAttributesClassName ?? "<unset>", "volumeAttributesClassName may be used to set the VolumeAttributesClass used by this claim."),
    AGE,
    wide(col("VolumeMode", (o) => o.spec?.volumeMode ?? "Filesystem", "volumeMode defines what type of volume is required by the claim.")),
  ],
  persistentvolumes: [
    col("Capacity", (o) => o.spec?.capacity?.storage ?? "", "capacity is the description of the persistent volume's resources and capacity."),
    col("Access Modes", (o) => accessModes(o.spec?.accessModes), "accessModes contains all ways the volume can be mounted."),
    col("Reclaim Policy", (o) => o.spec?.persistentVolumeReclaimPolicy ?? "Retain", "persistentVolumeReclaimPolicy defines what happens to a persistent volume when released from its claim."),
    col("Status", (o) => o.status?.phase ?? "Pending", "phase indicates if a volume is available, bound to a claim, or released by a claim."),
    col("Claim", (o) => (o.spec?.claimRef ? `${o.spec.claimRef.namespace}/${o.spec.claimRef.name}` : ""), "claimRef is part of a bi-directional binding between PersistentVolume and PersistentVolumeClaim."),
    col("StorageClass", (o) => o.spec?.storageClassName ?? "", "storageClassName is the name of StorageClass to which this persistent volume belongs."),
    col("VolumeAttributesClass", (o) => o.spec?.volumeAttributesClassName ?? "<unset>", "Name of VolumeAttributesClass to which this persistent volume belongs."),
    col("Reason", (o) => o.status?.reason ?? "", "reason is a brief CamelCase string that describes any failure."),
    AGE,
    wide(col("VolumeMode", (o) => o.spec?.volumeMode ?? "Filesystem", "volumeMode defines if a volume is intended to be used with a formatted filesystem or to remain in raw block state.")),
  ],
  events: [
    col("Last Seen", (o) => since(o.lastTimestamp ?? o.eventTime ?? o.metadata.creationTimestamp), "The time at which the most recent occurrence of this event was recorded."),
    col("Type", (o) => o.type ?? "", "Type of this event (Normal, Warning), new types could be added in the future"),
    col("Reason", (o) => o.reason ?? "", "This should be a short, machine understandable string that gives the reason for the transition into the object's current status."),
    col("Object", (o) => `${String(o.involvedObject?.kind ?? "").toLowerCase()}/${o.involvedObject?.name ?? ""}`, "The object that this event is about."),
    wide(col("Subobject", (o) => o.involvedObject?.fieldPath ?? "", "If referring to a piece of an object, this string should contain a valid JSON/Go field access statement.")),
    wide(col("Source", (o) => [o.source?.component, o.source?.host].filter(Boolean).join(", "), "The component reporting this event.")),
    col("Message", (o) => o.message ?? "", "A human-readable description of the status of this operation."),
    wide(col("First Seen", (o) => since(o.firstTimestamp ?? o.metadata.creationTimestamp), "The time at which the event was first recorded.")),
    wide(int("Count", (o) => o.count ?? 1, "The number of times this event has occurred.")),
  ],
  serviceaccounts: [int("Secrets", (o) => o.secrets?.length ?? 0, "Secrets is a list of the secrets in the same namespace that pods running using this ServiceAccount are allowed to use."), AGE],
  resourcequotas: [
    AGE,
    col("Request", quota(false), "Request represents a minimum amount of cpu/memory that a container may consume."),
    col("Limit", quota(true), "Limits control the maximum amount of cpu/memory that a container may use independent of contention on the node."),
  ],
  "deployments.apps": [
    col("Ready", (o) => `${o.status?.readyReplicas ?? 0}/${o.spec?.replicas ?? 0}`, "Number of the pod with ready state"),
    int("Up-to-date", (o) => o.status?.updatedReplicas ?? 0, "Total number of non-terminated pods targeted by this deployment that have the desired template spec."),
    int("Available", (o) => o.status?.availableReplicas ?? 0, "Total number of available pods (ready for at least minReadySeconds) targeted by this deployment."),
    AGE,
    ...podTemplate((o) => o.spec?.template),
  ],
  "statefulsets.apps": [col("Ready", (o) => `${o.status?.readyReplicas ?? 0}/${o.spec?.replicas ?? 0}`, "Number of the pod with ready state"), AGE, ...podTemplate((o) => o.spec?.template, false)],
  "daemonsets.apps": [
    int("Desired", (o) => o.status?.desiredNumberScheduled ?? 0, "The total number of nodes that should be running the daemon pod."),
    int("Current", (o) => o.status?.currentNumberScheduled ?? 0, "The number of nodes that are running at least 1 daemon pod and are supposed to run the daemon pod."),
    int("Ready", (o) => o.status?.numberReady ?? 0, "The number of nodes that should be running the daemon pod and have one or more of the daemon pod running with a Ready Condition."),
    int("Up-to-date", (o) => o.status?.updatedNumberScheduled ?? 0, "The total number of nodes that are running updated daemon pod."),
    int("Available", (o) => o.status?.numberAvailable ?? 0, "The number of nodes that should be running the daemon pod and have one or more of the daemon pod running and available."),
    col("Node Selector", (o) => labels(o.spec?.template?.spec?.nodeSelector), "NodeSelector is a selector which must be true for the pod to fit on a node."),
    AGE,
    ...podTemplate((o) => o.spec?.template),
  ],
  "replicasets.apps": [
    int("Desired", (o) => o.spec?.replicas ?? 0, "Replicas is the number of desired pods."),
    int("Current", (o) => o.status?.replicas ?? 0, "Replicas is the most recently observed number of non-terminating pods."),
    int("Ready", (o) => o.status?.readyReplicas ?? 0, "The number of non-terminating pods targeted by this ReplicaSet with a Ready Condition."),
    AGE,
    ...podTemplate((o) => o.spec?.template),
  ],
  "jobs.batch": [
    col("Status", jobStatus, "Status of the job."),
    col("Completions", (o) => `${o.status?.succeeded ?? 0}/${o.spec?.completions ?? 1}`, "Specifies the desired number of successfully finished pods the job should be run with."),
    col("Duration", jobDuration, "Time required to complete the job."),
    AGE,
    ...podTemplate((o) => o.spec?.template),
  ],
  "cronjobs.batch": [
    col("Schedule", (o) => o.spec?.schedule ?? "", "The schedule in Cron format."),
    col("Timezone", (o) => o.spec?.timeZone ?? NONE, "The time zone name for the given schedule."),
    col("Suspend", (o) => !!o.spec?.suspend, "This flag tells the controller to suspend subsequent executions.", "boolean"),
    int("Active", (o) => o.status?.active?.length ?? 0, "A list of pointers to currently running jobs."),
    col("Last Schedule", (o) => since(o.status?.lastScheduleTime), "Information when was the last time the job was successfully scheduled."),
    AGE,
    ...podTemplate((o) => o.spec?.jobTemplate?.spec?.template),
  ],
  "endpointslices.discovery.k8s.io": [
    col("AddressType", (o) => o.addressType ?? "", "addressType specifies the type of address carried by this EndpointSlice."),
    col("Ports", (o) => (o.ports?.length ? o.ports.map((p: any) => p.port).join(",") : "<unset>"), "ports specifies the list of network ports exposed by each endpoint in this slice."),
    col("Endpoints", (o) => (o.endpoints?.length ? o.endpoints.flatMap((e: any) => e.addresses ?? []).join(",") : "<unset>"), "endpoints is a list of unique endpoints in this slice."),
    AGE,
  ],
  "ingresses.networking.k8s.io": [
    col("Class", (o) => o.spec?.ingressClassName ?? NONE, "ingressClassName is the name of an IngressClass cluster resource."),
    col("Hosts", (o) => (o.spec?.rules?.length ? o.spec.rules.map((r: any) => r.host ?? "*").join(",") : "*"), "Hosts that incoming requests are matched against before the ingress rule."),
    col("Address", (o) => (o.status?.loadBalancer?.ingress ?? []).map((i: any) => i.ip ?? i.hostname).join(","), "Address is a list containing ingress points for the load-balancer."),
    col("Ports", (o) => (o.spec?.tls?.length ? "80, 443" : "80"), "Ports of TLS configurations that open."),
    AGE,
  ],
  "networkpolicies.networking.k8s.io": [col("Pod-Selector", (o) => labels(o.spec?.podSelector?.matchLabels), "The specific set of pods (as declared by the label selector) on which this NetworkPolicy is applicable."), AGE],
  "horizontalpodautoscalers.autoscaling": [
    col("Reference", (o) => `${o.spec?.scaleTargetRef?.kind}/${o.spec?.scaleTargetRef?.name}`, "scaleTargetRef points to the target resource to scale."),
    col("Targets", hpaTargets, "metrics contains the specifications for which to use to calculate the desired replica count."),
    col("MinPods", (o) => String(o.spec?.minReplicas ?? "<unset>"), "minReplicas is the lower limit for the number of replicas to which the autoscaler can scale down."),
    int("MaxPods", (o) => o.spec?.maxReplicas ?? 0, "maxReplicas is the upper limit for the number of replicas to which the autoscaler can scale up."),
    int("Replicas", (o) => o.status?.currentReplicas ?? 0, "currentReplicas is current number of replicas of pods managed by this autoscaler."),
    AGE,
  ],
  "storageclasses.storage.k8s.io": [
    col("Provisioner", (o) => o.provisioner ?? "", "provisioner indicates the type of the provisioner."),
    col("ReclaimPolicy", (o) => o.reclaimPolicy ?? "Delete", "reclaimPolicy controls the reclaimPolicy for dynamically provisioned PersistentVolumes of this storage class."),
    col("VolumeBindingMode", (o) => o.volumeBindingMode ?? "Immediate", "volumeBindingMode indicates how PersistentVolumeClaims should be provisioned and bound."),
    col("AllowVolumeExpansion", (o) => !!o.allowVolumeExpansion, "allowVolumeExpansion shows whether the storage class allow volume expand.", "boolean"),
    AGE,
  ],
  "roles.rbac.authorization.k8s.io": [CREATED_AT],
  "clusterroles.rbac.authorization.k8s.io": [CREATED_AT],
  "rolebindings.rbac.authorization.k8s.io": [
    col("Role", (o) => `${o.roleRef?.kind}/${o.roleRef?.name}`, "RoleRef can reference a Role in the current namespace or a ClusterRole in the global namespace."),
    AGE,
    wide(col("Users", subjects("User"), "Users in the roleBinding")),
    wide(col("Groups", subjects("Group"), "Groups in the roleBinding")),
    wide(col("ServiceAccounts", subjects("ServiceAccount"), "ServiceAccounts in the roleBinding")),
  ],
  "customresourcedefinitions.apiextensions.k8s.io": [CREATED_AT],
  // OpenShift's own API server prints its Routes, and no Age.
  "routes.route.openshift.io": [
    col("Host/Port", routeHost, "host is an alias/DNS that points to the service."),
    col("Path", (o) => o.spec?.path ?? "", "path that the router watches for, to route traffic for to the service."),
    col("Services", routeServices, "Primary and alternate route backends."),
    col("Port", (o) => String(o.spec?.port?.targetPort ?? "<all>"), "If specified, the port to be used by the router."),
    col("Termination", (o) => [o.spec?.tls?.termination, o.spec?.tls?.insecureEdgeTerminationPolicy].filter(Boolean).join("/"), "Indicates termination type."),
    col("Wildcard", (o) => o.spec?.wildcardPolicy ?? "", "Wildcard policy if any for the route."),
  ],
}

/** The host a router took it by, or why none did. */
function routeHost(o: K8sObject): string {
  const ingress: any[] = o.status?.ingress ?? []
  const admitted = ingress.map((i) => ({ host: i.host, condition: i.conditions?.find((c: any) => c.type === "Admitted") }))
  const taken = admitted.filter((i) => i.condition?.status === "True")
  const refused = admitted.filter((i) => i.condition?.status === "False")
  if (!o.status?.ingress) return o.spec?.host ?? ""
  if (!taken.length) return refused.length ? refused[refused.length - 1].condition.reason : "Pending"
  return taken[0].host + (refused.length ? ` ... ${refused.length} rejected` : taken.length > 1 ? ` ... ${taken.length - 1} more` : "")
}

/** Each backend, and its share where there are several. */
function routeServices(o: K8sObject): string {
  const backends: any[] = [o.spec?.to, ...(o.spec?.alternateBackends ?? [])].filter(Boolean)
  const whole = backends.reduce((n, b) => n + (b.weight ?? 0), 0)
  return backends.map((b) => (b.weight === undefined || (backends.length === 1 && whole) ? b.name : `${b.name}(${whole ? Math.floor((b.weight * 100) / whole) : 0}%)`)).join(",")
}

/** A CRD's table: its printer columns, read by their JSONPath, dates printed as how long ago. */
function crdPrinter(t: ResourceType): Printed[] {
  const cols = (t.printerColumns ?? []).map<Printed>((c) => [
    { name: c.name, type: c.type, ...(c.priority ? { priority: c.priority } : {}) },
    (o) => {
      const v = getPath(o, jsonPathToPath(c.jsonPath))
      return c.type === "date" && typeof v === "string" ? formatAge(v) : (v ?? null)
    },
  ])
  // With none of its own, the server prints when it was created.
  return cols.length ? cols : [AGE]
}

const printerOf = (t: ResourceType): Printed[] => [NAME, ...(PRINTERS[t.group ? `${t.resource}.${t.group}` : t.resource] ?? (t.builtin ? [AGE] : crdPrinter(t)))]

/** metrics-server is asked for what it measured, which no table of its holds whole. */
const printed = (t: ResourceType) => t.group !== METRICS_GROUP

/** The columns of the table `t` is printed in; none where the server prints no table. */
export function tableColumns(t: ResourceType): TableColumn[] {
  return printed(t) ? printerOf(t).map(([c]) => c) : []
}

/** `obj`'s row in that table, each cell by its column's name. */
export function tableCells(t: ResourceType, obj: K8sObject): Record<string, unknown> | undefined {
  return printed(t) ? Object.fromEntries(printerOf(t).map(([c, cell]) => [c.name, cell(obj)])) : undefined
}
