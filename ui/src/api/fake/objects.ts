// Builders for realistic Kubernetes objects. Used to seed the fleet and by
// the fake controllers when the user scales, restarts or creates workloads.

import type { K8sObject, ObjectMeta, OwnerReference } from "../types"
import { ago, DAY, HOUR, MIN, rng, uid, type Rng } from "./rand"

export type Fault = "CrashLoopBackOff" | "ImagePullBackOff" | "Unschedulable" | "UnboundPVC"
export type PodState = "Running" | "ContainerCreating" | Fault

export interface BuildCtx {
  cluster: string
  r: Rng
  nodes: string[]
  storageClass: string
}

export function meta(ctx: BuildCtx, name: string, namespace: string | undefined, ageMs: number, extra: Partial<ObjectMeta> = {}): ObjectMeta {
  return {
    name,
    ...(namespace ? { namespace } : {}),
    uid: uid(ctx.r),
    resourceVersion: String(ctx.r.int(10_000, 9_999_999)),
    generation: 1,
    creationTimestamp: ago(ageMs),
    ...extra,
  }
}

export function ownerRef(obj: K8sObject): OwnerReference {
  return { apiVersion: obj.apiVersion, kind: obj.kind, name: obj.metadata.name, uid: obj.metadata.uid!, controller: true }
}

export function templateHash(template: unknown): string {
  return rng(JSON.stringify(template)).hash(10)
}

// ------------------------------------------------------------------ workloads

export interface WorkloadSeed {
  name: string
  kind: "Deployment" | "StatefulSet" | "DaemonSet"
  image: string
  replicas?: number
  port?: number
  /** Per-replica volume size for StatefulSets. */
  storage?: string
  /** Public host; adds an Ingress and a cert-manager Certificate. */
  host?: string
  fault?: Fault
  /** How many replicas carry the fault (from the last one backwards). Default 1. */
  faultCount?: number
  cpu?: string
  memory?: string
  component?: string
  /** The `app` label, when a canary shares it (and its Service) with the stable Deployment. Default: the name. */
  app?: string
  /** The `track` label (stable, canary); part of the selector when set. */
  track?: string
  /** More pod labels, e.g. those a controller stamps on what it runs. */
  labels?: Record<string, string>
  /** Its pods' annotations: what asks a webhook for something. */
  annotations?: Record<string, string>
  /** Containers beside the app's, after it; the app stays the default for exec and logs. */
  sidecars?: { name: string; image: string }[]
  /** The SecretProviderClass its app mounts secrets from, as files (see `secretsstore.ts`). */
  secretClass?: string
}

export function workloadLabels(ns: string, w: { name: string; component?: string; app?: string; track?: string; labels?: Record<string, string> }, team?: string): Record<string, string> {
  return {
    app: w.app ?? w.name,
    "app.kubernetes.io/name": w.app ?? w.name,
    "app.kubernetes.io/part-of": ns,
    ...(w.component ? { "app.kubernetes.io/component": w.component } : {}),
    ...(w.track ? { track: w.track } : {}),
    ...(team ? { team } : {}),
    ...w.labels,
  }
}

export function podTemplate(ns: string, w: WorkloadSeed, team?: string) {
  const app = w.app ?? w.name
  return {
    metadata: {
      labels: workloadLabels(ns, w, team),
      // What `kubectl exec` and `kubectl logs` pick without `-c`.
      ...(w.sidecars?.length || w.annotations ? { annotations: { ...(w.sidecars?.length ? { "kubectl.kubernetes.io/default-container": app } : {}), ...w.annotations } } : {}),
    },
    spec: {
      containers: [
        {
          name: app,
          image: w.image,
          ...(w.port ? { ports: [{ name: "http", containerPort: w.port, protocol: "TCP" }] } : {}),
          // Whatever listens on a port is probed on it; workers that don't have no probes.
          ...(w.port
            ? {
                readinessProbe: { tcpSocket: { port: w.port }, periodSeconds: 10 },
                livenessProbe: { tcpSocket: { port: w.port }, initialDelaySeconds: 15, periodSeconds: 20 },
              }
            : {}),
          resources: {
            requests: { cpu: w.cpu ?? "250m", memory: w.memory ?? "256Mi" },
            limits: { memory: w.memory ?? "256Mi" },
          },
          ...(w.secretClass ? { volumeMounts: [{ name: "secrets", mountPath: "/mnt/secrets", readOnly: true }] } : {}),
        },
        ...(w.sidecars ?? []).map((c) => ({ ...c, resources: { requests: { cpu: "50m", memory: "64Mi" }, limits: { memory: "128Mi" } } })),
      ],
      ...(w.secretClass ? { volumes: [{ name: "secrets", csi: { driver: "secrets-store.csi.k8s.io", readOnly: true, volumeAttributes: { secretProviderClass: w.secretClass } } }] } : {}),
    },
  }
}

export function makeWorkload(ctx: BuildCtx, ns: string, w: WorkloadSeed, team: string | undefined, ageMs: number): K8sObject {
  const labels = workloadLabels(ns, w, team)
  const annotations: Record<string, string> = {}
  if (w.fault) annotations["fake.kubernetic.com/fault"] = `${w.fault}:${w.faultCount ?? 1}`
  const spec: Record<string, unknown> = {
    selector: { matchLabels: { app: w.app ?? w.name, ...(w.track ? { track: w.track } : {}) } },
    template: podTemplate(ns, w, team),
  }
  if (w.kind !== "DaemonSet") spec.replicas = w.replicas ?? 1
  if (w.kind === "Deployment") spec.strategy = { type: "RollingUpdate", rollingUpdate: { maxSurge: "25%", maxUnavailable: "25%" } }
  if (w.kind === "StatefulSet") {
    spec.serviceName = w.name
    if (w.storage) {
      spec.volumeClaimTemplates = [
        {
          metadata: { name: "data" },
          spec: { accessModes: ["ReadWriteOnce"], storageClassName: ctx.storageClass, resources: { requests: { storage: w.storage } } },
        },
      ]
    }
  }
  return {
    apiVersion: "apps/v1",
    kind: w.kind,
    metadata: meta(ctx, w.name, ns, ageMs, { labels, annotations }),
    spec,
    status: {},
  }
}

export function makeReplicaSet(ctx: BuildCtx, deploy: K8sObject, hash: string, replicas: number, ageMs: number): K8sObject {
  return {
    apiVersion: "apps/v1",
    kind: "ReplicaSet",
    metadata: meta(ctx, `${deploy.metadata.name}-${hash}`, deploy.metadata.namespace, ageMs, {
      labels: { ...deploy.spec.template.metadata.labels, "pod-template-hash": hash },
      annotations: { "deployment.kubernetes.io/revision": String(deploy.metadata.generation ?? 1) },
      ownerReferences: [ownerRef(deploy)],
    }),
    spec: {
      replicas,
      selector: { matchLabels: { ...deploy.spec.selector.matchLabels, "pod-template-hash": hash } },
      template: {
        ...deploy.spec.template,
        metadata: { ...deploy.spec.template.metadata, labels: { ...deploy.spec.template.metadata.labels, "pod-template-hash": hash } },
      },
    },
    status: { replicas, readyReplicas: replicas, availableReplicas: replicas },
  }
}

export function makePod(
  ctx: BuildCtx,
  owner: K8sObject,
  template: { metadata: { labels: Record<string, string>; annotations?: Record<string, string> }; spec: { containers: { name: string; image: string }[] } },
  name: string,
  state: PodState,
  ageMs: number,
): K8sObject {
  const pod: K8sObject = {
    apiVersion: "v1",
    kind: "Pod",
    metadata: meta(ctx, name, owner.metadata.namespace, ageMs, {
      labels: { ...template.metadata.labels },
      ...(template.metadata.annotations ? { annotations: { ...template.metadata.annotations } } : {}),
      // As every controller asks for its pods' names, but those that number them.
      ...(new RegExp(`^${owner.metadata.name}-[a-z0-9]{5}$`).test(name) ? { generateName: `${owner.metadata.name}-` } : {}),
      ownerReferences: [ownerRef(owner)],
    }),
    spec: {
      ...structuredClone(template.spec),
      nodeName: state === "Unschedulable" || state === "UnboundPVC" ? undefined : ctx.r.pick(ctx.nodes),
      restartPolicy: "Always",
      serviceAccountName: "default",
    },
    status: {},
  }
  setPodState(ctx.r, pod, state)
  return pod
}

/** The statuses of a started pod's init containers: done, but for its sidecars, which run on. */
export function initContainerStatuses(pod: K8sObject) {
  const at = pod.metadata.creationTimestamp!
  return pod.spec.initContainers?.map((c: { name: string; image: string; restartPolicy?: string }) => ({
    name: c.name,
    image: c.image,
    ready: true,
    started: c.restartPolicy === "Always",
    restartCount: 0,
    state: c.restartPolicy === "Always" ? { running: { startedAt: at } } : { terminated: { exitCode: 0, reason: "Completed", startedAt: at, finishedAt: at } },
  }))
}

export function setPodState(r: Rng, pod: K8sObject, state: PodState) {
  const started = pod.metadata.creationTimestamp!
  const containers: { name: string; image: string }[] = pod.spec.containers
  const ip = `10.${r.int(0, 63)}.${r.int(0, 255)}.${r.int(2, 254)}`
  const cond = (type: string, status: string, extra: Record<string, string> = {}) => ({
    type,
    status,
    lastTransitionTime: started,
    ...extra,
  })
  const base = { hostIP: pod.spec.nodeName ? `10.128.0.${r.int(2, 60)}` : undefined, startTime: started, qosClass: "Burstable", ...(pod.spec.initContainers ? { initContainerStatuses: initContainerStatuses(pod) } : {}) }
  switch (state) {
    case "Running":
      pod.status = {
        ...base,
        phase: "Running",
        podIP: ip,
        conditions: [cond("Initialized", "True"), cond("Ready", "True"), cond("ContainersReady", "True"), cond("PodScheduled", "True")],
        containerStatuses: containers.map((c) => {
          const restartCount = r.next() < 0.15 ? r.int(1, 3) : 0
          // Halfway through its life, when it has restarted.
          const at = restartCount ? new Date((Date.parse(started) + Date.now()) / 2).toISOString() : started
          return {
            name: c.name,
            image: c.image,
            ready: true,
            started: true,
            restartCount,
            state: { running: { startedAt: at } },
            ...(restartCount ? { lastState: { terminated: { exitCode: 1, reason: "Error", startedAt: started, finishedAt: at } } } : {}),
          }
        }),
      }
      return
    case "ContainerCreating":
      pod.status = {
        ...base,
        phase: "Pending",
        conditions: [cond("Initialized", "True"), cond("Ready", "False"), cond("PodScheduled", "True")],
        containerStatuses: containers.map((c) => ({
          name: c.name,
          image: c.image,
          ready: false,
          restartCount: 0,
          state: { waiting: { reason: "ContainerCreating" } },
        })),
      }
      return
    case "CrashLoopBackOff":
      pod.status = {
        ...base,
        phase: "Running",
        podIP: ip,
        conditions: [cond("Initialized", "True"), cond("Ready", "False", { reason: "ContainersNotReady" }), cond("PodScheduled", "True")],
        // The app crashes; its sidecars keep running.
        containerStatuses: containers.map((c, i) =>
          i > 0
            ? { name: c.name, image: c.image, ready: true, started: true, restartCount: 0, state: { running: { startedAt: started } } }
            : {
          name: c.name,
          image: c.image,
          ready: false,
          restartCount: r.int(12, 48),
          state: { waiting: { reason: "CrashLoopBackOff", message: `back-off 5m0s restarting failed container=${c.name} pod=${pod.metadata.name}` } },
          lastState: { terminated: { exitCode: 1, reason: "Error", finishedAt: ago(r.int(1, 4) * MIN) } },
              },
        ),
      }
      return
    case "ImagePullBackOff":
      pod.status = {
        ...base,
        phase: "Pending",
        conditions: [cond("Initialized", "True"), cond("Ready", "False", { reason: "ContainersNotReady" }), cond("PodScheduled", "True")],
        containerStatuses: containers.map((c) => ({
          name: c.name,
          image: c.image,
          ready: false,
          restartCount: 0,
          state: { waiting: { reason: "ImagePullBackOff", message: `Back-off pulling image "${c.image}"` } },
        })),
      }
      return
    case "Unschedulable":
    case "UnboundPVC":
      pod.status = {
        phase: "Pending",
        qosClass: "Burstable",
        conditions: [
          cond("PodScheduled", "False", {
            reason: "Unschedulable",
            message:
              state === "UnboundPVC"
                ? "0/3 nodes are available: pod has unbound immediate PersistentVolumeClaims. preemption: 0/3 nodes are available: 3 Preemption is not helpful for scheduling."
                : "0/5 nodes are available: 5 Insufficient cpu. preemption: 0/5 nodes are available: 5 No preemption victims found for incoming pod.",
          }),
        ],
      }
      return
  }
}

/**
 * A bad image or a crashing binary hits every replica; scheduling and volume
 * problems hit the last `count` replicas.
 */
export function podStateForReplica(fault: string | undefined, index: number, replicas: number): PodState {
  if (!fault) return "Running"
  const [kind, count] = fault.split(":")
  if (kind === "CrashLoopBackOff" || kind === "ImagePullBackOff") return kind
  return index >= replicas - Number(count || 1) ? (kind as Fault) : "Running"
}

// ------------------------------------------------------------------ status

export function isPodReady(pod: K8sObject): boolean {
  return pod.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True") ?? false
}

export function workloadStatus(obj: K8sObject, pods: K8sObject[]) {
  const ready = pods.filter(isPodReady).length
  if (obj.kind === "DaemonSet") {
    obj.status = { desiredNumberScheduled: pods.length, currentNumberScheduled: pods.length, numberReady: ready, numberAvailable: ready, updatedNumberScheduled: pods.length }
    return
  }
  const want = obj.spec.replicas ?? 1
  obj.status = {
    observedGeneration: obj.metadata.generation,
    replicas: pods.length,
    updatedReplicas: pods.length,
    readyReplicas: ready,
    availableReplicas: ready,
    ...(obj.kind === "StatefulSet" ? { currentReplicas: pods.length } : {}),
    conditions:
      obj.kind === "Deployment"
        ? [
            {
              type: "Available",
              status: ready >= Math.max(1, Math.ceil(want * 0.75)) || want === 0 ? "True" : "False",
              reason: ready >= want ? "MinimumReplicasAvailable" : "MinimumReplicasUnavailable",
              message: ready >= want ? "Deployment has minimum availability." : "Deployment does not have minimum availability.",
              lastTransitionTime: obj.metadata.creationTimestamp,
            },
            {
              type: "Progressing",
              status: "True",
              reason: "NewReplicaSetAvailable",
              message: `ReplicaSet has successfully progressed.`,
              lastTransitionTime: obj.metadata.creationTimestamp,
            },
          ]
        : undefined,
  }
}

// ------------------------------------------------------------------ misc objects

export function makeEvent(
  ctx: BuildCtx,
  involved: K8sObject,
  type: "Normal" | "Warning",
  reason: string,
  message: string,
  opts: { count?: number; ageMs?: number; firstAgeMs?: number; source?: string } = {},
): K8sObject {
  const last = opts.ageMs ?? ctx.r.int(1, 50) * MIN
  return {
    apiVersion: "v1",
    kind: "Event",
    metadata: meta(ctx, `${involved.metadata.name}.${ctx.r.hash(16)}`, involved.metadata.namespace ?? "default", opts.firstAgeMs ?? last),
    involvedObject: {
      apiVersion: involved.apiVersion,
      kind: involved.kind,
      name: involved.metadata.name,
      namespace: involved.metadata.namespace,
      uid: involved.metadata.uid,
    },
    type,
    reason,
    message,
    count: opts.count ?? 1,
    firstTimestamp: ago(opts.firstAgeMs ?? last),
    lastTimestamp: ago(last),
    source: { component: opts.source ?? "kubelet" },
  }
}

/**
 * A Deployment an operator created for `owner` (e.g. a Pooler's PgBouncer),
 * with its ReplicaSet, running pods and a Service of the same name.
 */
export function makeDeploymentChain(
  ctx: BuildCtx,
  owner: K8sObject,
  d: { name: string; image: string; replicas: number; port: number; labels: Record<string, string>; ageMs: number },
): K8sObject[] {
  const ns = owner.metadata.namespace!
  const deploy: K8sObject = {
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: meta(ctx, d.name, ns, d.ageMs, { labels: { ...d.labels }, ownerReferences: [ownerRef(owner)] }),
    spec: {
      replicas: d.replicas,
      selector: { matchLabels: { ...d.labels } },
      strategy: { type: "RollingUpdate", rollingUpdate: { maxSurge: "25%", maxUnavailable: "25%" } },
      template: podTemplate(ns, { name: d.name, kind: "Deployment", image: d.image, port: d.port, cpu: "100m", memory: "128Mi" }),
    },
    status: {},
  }
  deploy.spec.template.metadata.labels = { ...d.labels }
  const hash = templateHash(deploy.spec.template)
  const rs = makeReplicaSet(ctx, deploy, hash, d.replicas, d.ageMs)
  const podAge = ctx.r.int(2, 72) * HOUR
  const pods = Array.from({ length: d.replicas }, () => makePod(ctx, rs, rs.spec.template, `${rs.metadata.name}-${ctx.r.hash(5)}`, "Running", podAge))
  workloadStatus(rs, pods)
  workloadStatus(deploy, pods)
  const svc: K8sObject = {
    apiVersion: "v1",
    kind: "Service",
    metadata: meta(ctx, d.name, ns, d.ageMs, { labels: { ...d.labels }, ownerReferences: [ownerRef(owner)] }),
    spec: { type: "ClusterIP", clusterIP: `10.96.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`, selector: { ...d.labels }, ports: [{ name: "pgbouncer", port: d.port, targetPort: d.port, protocol: "TCP" }] },
    status: { loadBalancer: {} },
  }
  return [deploy, rs, ...pods, svc]
}

export function makeService(ctx: BuildCtx, ns: string, name: string, port: number, labels: Record<string, string>, ageMs: number, type = "ClusterIP"): K8sObject {
  const svc: K8sObject = {
    apiVersion: "v1",
    kind: "Service",
    metadata: meta(ctx, name, ns, ageMs, { labels }),
    spec: {
      type,
      selector: { app: labels.app },
      clusterIP: `10.96.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`,
      ports: [{ name: "http", port: port === 8080 ? 80 : port, targetPort: port, protocol: "TCP" }],
    },
    status: { loadBalancer: {} },
  }
  if (type === "LoadBalancer") {
    svc.spec.ports = [
      { name: "http", port: 80, targetPort: 80, protocol: "TCP" },
      { name: "https", port: 443, targetPort: 443, protocol: "TCP" },
    ]
    svc.status.loadBalancer = { ingress: [{ ip: `34.${ctx.r.int(20, 160)}.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}` }] }
  }
  return svc
}

/** The EndpointSlice the endpoint-slice controller keeps for a Service: its ready pods' addresses. */
export function makeEndpointSlice(ctx: BuildCtx, svc: K8sObject, pods: K8sObject[]): K8sObject {
  return {
    apiVersion: "discovery.k8s.io/v1",
    kind: "EndpointSlice",
    metadata: meta(ctx, `${svc.metadata.name}-${ctx.r.hash(5)}`, svc.metadata.namespace, Date.now() - Date.parse(svc.metadata.creationTimestamp!), {
      labels: { "kubernetes.io/service-name": svc.metadata.name, "endpointslice.kubernetes.io/managed-by": "endpointslice-controller.k8s.io" },
      ownerReferences: [ownerRef(svc)],
    }),
    addressType: "IPv4",
    endpoints: pods.map((p) => ({
      addresses: [p.status?.podIP ?? `10.${ctx.r.int(0, 255)}.${ctx.r.int(0, 255)}.${ctx.r.int(2, 254)}`],
      conditions: { ready: p.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True") ?? false },
      targetRef: { kind: "Pod", namespace: p.metadata.namespace, name: p.metadata.name, uid: p.metadata.uid },
      ...(p.spec?.nodeName ? { nodeName: p.spec.nodeName } : {}),
    })),
    ports: (svc.spec.ports ?? []).map((pt: { name: string; targetPort: number; protocol: string }) => ({ name: pt.name, port: pt.targetPort, protocol: pt.protocol })),
  }
}

export function makePvc(ctx: BuildCtx, ns: string, name: string, size: string, labels: Record<string, string>, ageMs: number, bound: boolean): { pvc: K8sObject; pv?: K8sObject } {
  const volumeName = `pvc-${uid(ctx.r)}`
  const pvc: K8sObject = {
    apiVersion: "v1",
    kind: "PersistentVolumeClaim",
    metadata: meta(ctx, name, ns, ageMs, { labels, annotations: bound ? { "pv.kubernetes.io/bind-completed": "yes" } : {} }),
    spec: {
      accessModes: ["ReadWriteOnce"],
      storageClassName: ctx.storageClass,
      resources: { requests: { storage: size } },
      volumeMode: "Filesystem",
      ...(bound ? { volumeName } : {}),
    },
    status: bound ? { phase: "Bound", accessModes: ["ReadWriteOnce"], capacity: { storage: size } } : { phase: "Pending" },
  }
  if (!bound) return { pvc }
  const pv: K8sObject = {
    apiVersion: "v1",
    kind: "PersistentVolume",
    metadata: meta(ctx, volumeName, undefined, ageMs),
    spec: {
      capacity: { storage: size },
      accessModes: ["ReadWriteOnce"],
      persistentVolumeReclaimPolicy: "Delete",
      storageClassName: ctx.storageClass,
      claimRef: { kind: "PersistentVolumeClaim", namespace: ns, name },
    },
    status: { phase: "Bound" },
  }
  return { pvc, pv }
}

export function makeNode(
  ctx: BuildCtx,
  name: string,
  opts: { pool: string; instanceType: string; cpu: number; memoryGi: number; zone: string; version: string; ready: boolean; role?: string; ageMs: number; os: string; runtime: string },
): K8sObject {
  const heartbeat = opts.ready ? ago(ctx.r.int(5, 40) * 1000) : ago(47 * MIN)
  const c = (type: string, status: string, reason: string, message: string) => ({
    type,
    status,
    reason,
    message,
    lastHeartbeatTime: heartbeat,
    lastTransitionTime: opts.ready ? ago(opts.ageMs) : ago(47 * MIN),
  })
  const unknown = !opts.ready
  return {
    apiVersion: "v1",
    kind: "Node",
    metadata: meta(ctx, name, undefined, opts.ageMs, {
      labels: {
        "kubernetes.io/hostname": name,
        "kubernetes.io/os": "linux",
        "kubernetes.io/arch": "amd64",
        "node.kubernetes.io/instance-type": opts.instanceType,
        "topology.kubernetes.io/zone": opts.zone,
        "portal.kubernetic.com/pool": opts.pool,
        ...(opts.role ? { [`node-role.kubernetes.io/${opts.role}`]: "" } : {}),
      },
    }),
    spec: {
      podCIDR: `10.${ctx.r.int(0, 63)}.${ctx.r.int(0, 255)}.0/24`,
      providerID: `fake://${ctx.cluster}/${name}`,
      ...(unknown
        ? {
            taints: [
              { key: "node.kubernetes.io/unreachable", effect: "NoSchedule", timeAdded: ago(46 * MIN) },
              { key: "node.kubernetes.io/unreachable", effect: "NoExecute", timeAdded: ago(46 * MIN) },
            ],
          }
        : {}),
    },
    status: {
      capacity: { cpu: String(opts.cpu), memory: `${opts.memoryGi}Gi`, pods: "110", "ephemeral-storage": "100Gi" },
      allocatable: { cpu: `${opts.cpu * 1000 - 140}m`, memory: `${(opts.memoryGi * 0.92).toFixed(1)}Gi`, pods: "110" },
      conditions: unknown
        ? [
            c("MemoryPressure", "Unknown", "NodeStatusUnknown", "Kubelet stopped posting node status."),
            c("DiskPressure", "Unknown", "NodeStatusUnknown", "Kubelet stopped posting node status."),
            c("PIDPressure", "Unknown", "NodeStatusUnknown", "Kubelet stopped posting node status."),
            c("Ready", "Unknown", "NodeStatusUnknown", "Kubelet stopped posting node status."),
          ]
        : [
            c("MemoryPressure", "False", "KubeletHasSufficientMemory", "kubelet has sufficient memory available"),
            c("DiskPressure", "False", "KubeletHasNoDiskPressure", "kubelet has no disk pressure"),
            c("PIDPressure", "False", "KubeletHasSufficientPID", "kubelet has sufficient PID available"),
            c("Ready", "True", "KubeletReady", "kubelet is posting ready status"),
          ],
      addresses: [
        { type: "InternalIP", address: `10.128.0.${ctx.r.int(2, 250)}` },
        { type: "Hostname", address: name },
      ],
      nodeInfo: {
        kubeletVersion: opts.version,
        kubeProxyVersion: opts.version,
        osImage: opts.os,
        containerRuntimeVersion: opts.runtime,
        kernelVersion: "6.6.93+",
        architecture: "amd64",
        operatingSystem: "linux",
      },
    },
  }
}

export const AGE = { recent: 3 * HOUR, days: (n: number) => n * DAY }
