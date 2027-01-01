import type { K8sObject } from "../../types"
import { HUB_CLUSTER, IDP_GROUP, IDP_VERSION } from "../../idp"
import { displayStatus, parseApiVersion } from "@/lib/k8s"
import { parseQuantity } from "@/lib/quantity"
import {
  makeEndpointSlice,
  makeEvent,
  makeNode,
  makePod,
  makePvc,
  makeReplicaSet,
  makeService,
  makeWorkload,
  meta,
  ownerRef,
  podStateForReplica,
  templateHash,
  workloadStatus,
  type BuildCtx,
} from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import { certManagerObjects } from "./certmanager"
import { cnpgObjects, isCnpg } from "./cnpg"
import { pgoObjects } from "./crunchy"
import { crossplaneObjects, isManaged } from "./crossplane"
import { ARGO_CRDS, ARGO_WORKFLOWS_CRDS, CALICO_CRDS, CAPI_CRDS, CERT_MANAGER_CRDS, CILIUM_CRDS, CNPG_CRDS, CROSSPLANE_CRDS, ESO_CRDS, FLUX_CRDS, GATEKEEPER_CRDS, GATEWAY_CRDS, IDP_CRDS, ISTIO_CRDS, KARPENTER_CRDS, KEDA_CRDS, KEDA_HTTP_CRDS, KNATIVE_CRDS, KYVERNO_CRDS, LONGHORN_CRDS, METALLB_CRDS, MONITORING_CRDS, OLM_CRDS, OPENSHIFT_CRDS, PGO_CRDS, ROLLOUTS_CRDS, SEALED_SECRETS_CRDS, SECRETS_STORE_CRDS, SNAPSHOT_CRDS, SOURCE_WATCHER_CRDS, STRIMZI_CRDS, TEKTON_CRDS, TRIVY_CRDS, TRAEFIK_CRDS, VELERO_CRDS, VPA_CRDS } from "./crds"
import { CALICO_NS, calicoObjects } from "./calico"
import { ciliumObjects, hasCilium } from "./cilium"
import { ISTIO_NS, istioObjects } from "./istio"
import { hasSecretsStore, secretsStoreObjects } from "./secretsstore"
import { hasSnapshots, snapshotObjects } from "./snapshots"
import { VELERO_NS, veleroObjects } from "./velero"
import { hasVpa, vpaObjects } from "./vpa"
import { esoObjects } from "./eso"
import { appliedIn, fluxObjects } from "./flux"
import { GITHUB_CRDS, githubObjects } from "./github"
import { GATEWAY_NS, gatewayObjects } from "./gateway"
import { TRAEFIK_NS, traefikObjects } from "./traefik"
import { FLEET, shortName, type ClusterSeed } from "./fleet"
import { hasSealedSecrets, sealedSecretsObjects } from "./sealedSecrets"
import { hasKarpenter, karpenterObjects } from "./karpenter"
import { hasKeda, hasKedaHttp, kedaObjects } from "./keda"
import { hasOtel, OTEL_CRDS, OTEL_NS, OTEL_OPERATOR_NS, otelObjects } from "./opentelemetry"
import { gatekeeperObjects, GATEKEEPER_NS } from "./gatekeeper"
import { kyvernoObjects } from "./kyverno"
import { hasTrivy, TRIVY_NS, trivyObjects } from "./trivy"
import { argoWorkflowObjects, ARGO_WORKFLOWS_NS, hasArgoWorkflows } from "./argoWorkflows"
import { hasTekton, tektonObjects, TEKTON_NS } from "./tekton"
import { hasRollouts, rolloutObjects, ROLLOUTS_NS } from "./rollouts"
import { hasStrimzi, STREAMING_NS, STRIMZI_NS, strimziObjects } from "./strimzi"
import { hasLonghorn, LONGHORN_CLASS, LONGHORN_DRIVER, LONGHORN_NS, longhornObjects } from "./longhorn"
import { hasMetallb, metallbObjects, METALLB_NS } from "./metallb"
import { CAPI_NAMESPACES, clusterApiObjects, hasClusterApi } from "./clusterapi"
import { hasKnative, knativeObjects, KNATIVE_APPS_NS, KNATIVE_EVENTING_NS, KNATIVE_SERVING_NS, KOURIER_NS } from "./knative"
import { monitoringObjects } from "./monitoring"
import { olmObjects } from "./olm"
import { hasOpenShift, openshiftObjects } from "./openshift"

const STORAGE_CLASS: Record<string, string> = { gke: "standard-rwo", eks: "gp3", kind: "standard", k3s: "local-path", aks: "managed-csi", openshift: "gp3-csi" }
const ZONES: Record<string, string[]> = {
  "europe-west1": ["europe-west1-b", "europe-west1-c", "europe-west1-d"],
  "us-east-1": ["us-east-1a", "us-east-1b", "us-east-1c"],
  "ap-south-1": ["ap-south-1a"],
  "eu-central-1": ["eu-central-1a", "eu-central-1b", "eu-central-1c"],
  local: ["local"],
}

function nodeName(c: ClusterSeed, pool: string, r: ReturnType<typeof rng>): string {
  switch (c.spec.provider) {
    case "gke":
      return `gke-${shortName(c.name)}-${pool}-${r.hash(8)}-${r.hash(4)}`
    case "eks":
      return `ip-10-${r.int(0, 3)}-${r.int(0, 255)}-${r.int(2, 254)}.ec2.internal`
    case "openshift":
      return `ip-10-0-${r.int(0, 95)}-${r.int(2, 254)}.${c.spec.region}.compute.internal`
    case "kind":
      return `${c.name}-control-plane`
    default:
      return `${shortName(c.name)}-${pool}-${r.int(1, 9)}${r.int(0, 9)}`
  }
}

export interface SeededCluster {
  seed: ClusterSeed
  objects: K8sObject[]
}

function generateCluster(c: ClusterSeed): K8sObject[] {
  const r = rng(c.name)
  const out: K8sObject[] = []
  const clusterAge = c.ageDays * DAY
  const ctx: BuildCtx = { cluster: c.name, r, nodes: [], storageClass: hasLonghorn(c) ? LONGHORN_CLASS : STORAGE_CLASS[c.spec.provider] }

  // Nodes
  let notReady = c.notReadyNodes ?? 0
  const readyNodes: string[] = []
  for (const pool of c.pools) {
    for (let i = 0; i < pool.count; i++) {
      const name = nodeName(c, pool.name, r)
      const ready = !(notReady > 0 && i === pool.count - 1)
      if (!ready) notReady--
      out.push(
        makeNode(ctx, name, {
          pool: pool.name,
          instanceType: pool.instanceType,
          cpu: pool.cpu,
          memoryGi: pool.memoryGi,
          zone: r.pick(ZONES[c.spec.region] ?? ["zone-a"]),
          version: c.version.replace(/-eks.*|-gke.*|\+k3s.*/, ""),
          ready,
          role: c.spec.provider === "kind" ? "control-plane" : undefined,
          ageMs: r.int(2, Math.min(40, c.ageDays)) * DAY,
          os: c.spec.provider === "gke" ? "Container-Optimized OS from Google" : c.spec.provider === "eks" ? "Amazon Linux 2023.8" : "Debian GNU/Linux 12 (bookworm)",
          runtime: hasOpenShift(c) ? "cri-o://1.33.5" : "containerd://2.0.6",
        }),
      )
      if (ready) readyNodes.push(name)
    }
  }
  ctx.nodes = readyNodes

  const nodeObj = out.find((o) => o.kind === "Node" && o.status.conditions.some((x: { type: string; status: string }) => x.type === "Ready" && x.status !== "True"))
  if (nodeObj) {
    out.push(makeEvent(ctx, nodeObj, "Normal", "NodeNotReady", `Node ${nodeObj.metadata.name} status is now: NodeNotReady`, { ageMs: 47 * MIN, source: "node-controller" }))
  }

  // CRDs
  const nsNames = new Set(c.namespaces.map((n) => n.name))
  if (nsNames.has("cert-manager")) out.push(...structuredClone(CERT_MANAGER_CRDS))
  if (nsNames.has("monitoring")) out.push(...structuredClone(MONITORING_CRDS))
  if (nsNames.has("flux-system")) out.push(...structuredClone(FLUX_CRDS))
  if (nsNames.has("flux-system") && c.spec.environment === "management") out.push(...structuredClone(SOURCE_WATCHER_CRDS))
  if (nsNames.has("cnpg-system")) out.push(...structuredClone(CNPG_CRDS))
  if (nsNames.has("postgres-operator")) out.push(...structuredClone(PGO_CRDS))
  if (nsNames.has("external-secrets")) out.push(...structuredClone(ESO_CRDS))
  if (hasSecretsStore(c)) out.push(...structuredClone(SECRETS_STORE_CRDS))
  if (nsNames.has("kyverno")) out.push(...structuredClone(KYVERNO_CRDS))
  if (hasTrivy(c)) out.push(...structuredClone(TRIVY_CRDS))
  if (nsNames.has(GATEKEEPER_NS)) out.push(...structuredClone(GATEKEEPER_CRDS))
  if (hasRollouts(c)) out.push(...structuredClone(ROLLOUTS_CRDS))
  if (hasArgoWorkflows(c)) out.push(...structuredClone(ARGO_WORKFLOWS_CRDS))
  if (hasTekton(c)) out.push(...structuredClone(TEKTON_CRDS))
  if (hasOtel(c)) out.push(...structuredClone(OTEL_CRDS))
  if (hasMetallb(c)) out.push(...structuredClone(METALLB_CRDS))
  if (hasLonghorn(c)) out.push(...structuredClone(LONGHORN_CRDS))
  if (hasClusterApi(c)) out.push(...structuredClone(CAPI_CRDS))
  if (hasKnative(c)) out.push(...structuredClone(KNATIVE_CRDS))
  if (hasStrimzi(c)) out.push(...structuredClone(STRIMZI_CRDS))
  if (hasOpenShift(c)) out.push(...structuredClone(OPENSHIFT_CRDS), ...structuredClone(OLM_CRDS))
  if (hasKeda(c)) out.push(...structuredClone(KEDA_CRDS))
  if (hasKedaHttp(c)) out.push(...structuredClone(KEDA_HTTP_CRDS))
  if (hasSealedSecrets(c)) out.push(...structuredClone(SEALED_SECRETS_CRDS))
  if (hasKarpenter(c)) out.push(...structuredClone(KARPENTER_CRDS))
  if (nsNames.has("crossplane-system")) out.push(...structuredClone(CROSSPLANE_CRDS))
  if (nsNames.has(GATEWAY_NS)) out.push(...structuredClone(GATEWAY_CRDS))
  if (nsNames.has(TRAEFIK_NS)) out.push(...structuredClone(TRAEFIK_CRDS))
  if (hasSnapshots(c)) out.push(...structuredClone(SNAPSHOT_CRDS))
  if (nsNames.has(VELERO_NS)) out.push(...structuredClone(VELERO_CRDS))
  if (hasVpa(c)) out.push(...structuredClone(VPA_CRDS))
  if (nsNames.has(CALICO_NS)) out.push(...structuredClone(CALICO_CRDS))
  if (hasCilium(c)) out.push(...structuredClone(CILIUM_CRDS))
  if (nsNames.has(ISTIO_NS)) out.push(...structuredClone(ISTIO_CRDS))
  if (c.name === HUB_CLUSTER) out.push(...structuredClone(ARGO_CRDS), ...structuredClone(IDP_CRDS), ...structuredClone(GITHUB_CRDS))
  out.push({
    apiVersion: "storage.k8s.io/v1",
    kind: "StorageClass",
    metadata: meta(ctx, ctx.storageClass, undefined, clusterAge, { annotations: { "storageclass.kubernetes.io/is-default-class": "true" } }),
    provisioner: hasLonghorn(c) ? LONGHORN_DRIVER : { gke: "pd.csi.storage.gke.io", eks: "ebs.csi.aws.com", kind: "rancher.io/local-path", k3s: "rancher.io/local-path", aks: "disk.csi.azure.com", openshift: "ebs.csi.aws.com" }[c.spec.provider],
    reclaimPolicy: "Delete",
    volumeBindingMode: hasLonghorn(c) ? "Immediate" : "WaitForFirstConsumer",
    ...(hasLonghorn(c) ? { allowVolumeExpansion: true, parameters: { numberOfReplicas: "2", staleReplicaTimeout: "2880", fsType: "ext4" } } : {}),
  })

  for (const ns of [{ name: "default", workloads: [] as ClusterSeed["namespaces"][number]["workloads"], team: undefined }, ...c.namespaces]) {
    const nsAge = ns.name === "default" || ns.name === "kube-system" ? clusterAge : r.int(10, Math.max(11, c.ageDays - 5)) * DAY
    out.push({
      apiVersion: "v1",
      kind: "Namespace",
      metadata: meta(ctx, ns.name, undefined, nsAge, {
        labels: { "kubernetes.io/metadata.name": ns.name, ...(ns.team ? { team: ns.team } : {}) },
      }),
      spec: { finalizers: ["kubernetes"] },
      status: { phase: "Active" },
    })
    out.push({
      apiVersion: "v1",
      kind: "ServiceAccount",
      metadata: meta(ctx, "default", ns.name, nsAge),
    })
    out.push({
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: meta(ctx, "kube-root-ca.crt", ns.name, nsAge),
      data: { "ca.crt": "-----BEGIN CERTIFICATE-----\nMIIELDCCApSgAwIBAgIQ…\n-----END CERTIFICATE-----\n" },
    })

    for (const w of ns.workloads) {
      const wAge = r.int(1, 30) * DAY + r.int(0, 23) * HOUR
      const obj = makeWorkload(ctx, ns.name, w, ns.team, wAge)
      out.push(obj)
      const fault = obj.metadata.annotations?.["fake.kubernetic.com/fault"]
      const pods: K8sObject[] = []

      if (w.kind === "Deployment") {
        const hash = templateHash(obj.spec.template)
        const podAge = r.int(2, 72) * HOUR
        // An older, scaled-down ReplicaSet makes the rollout history look real.
        out.push(makeReplicaSet(ctx, obj, r.hash(10), 0, wAge))
        const rs = makeReplicaSet(ctx, obj, hash, obj.spec.replicas, podAge)
        rs.metadata.annotations!["deployment.kubernetes.io/revision"] = "2"
        obj.metadata.annotations!["deployment.kubernetes.io/revision"] = "2"
        obj.metadata.generation = 2
        out.push(rs)
        for (let i = 0; i < obj.spec.replicas; i++) {
          const state = podStateForReplica(fault, i, obj.spec.replicas)
          pods.push(makePod(ctx, rs, rs.spec.template, `${rs.metadata.name}-${r.hash(5)}`, state, state === "Running" ? podAge : r.int(20, 90) * MIN))
        }
        workloadStatus(rs, pods)
        out.push(
          makeEvent(ctx, obj, "Normal", "ScalingReplicaSet", `Scaled up replica set ${rs.metadata.name} from 0 to ${obj.spec.replicas}`, {
            ageMs: podAge,
            source: "deployment-controller",
          }),
        )
      } else if (w.kind === "StatefulSet") {
        for (let i = 0; i < obj.spec.replicas; i++) {
          const state = podStateForReplica(fault, i, obj.spec.replicas)
          const podName = `${obj.metadata.name}-${i}`
          if (w.storage) {
            const { pvc, pv } = makePvc(ctx, ns.name, `data-${podName}`, w.storage, { app: w.name }, wAge, state !== "UnboundPVC")
            out.push(pvc)
            if (pv) out.push(pv)
            if (state === "UnboundPVC") {
              out.push(
                makeEvent(ctx, pvc, "Warning", "ProvisioningFailed", `failed to provision volume with StorageClass "${ctx.storageClass}": rpc error: code = ResourceExhausted desc = Quota 'SSD_TOTAL_GB' exceeded. Limit: 500.0 in region europe-west1.`, {
                  count: r.int(30, 90),
                  ageMs: 2 * MIN,
                  firstAgeMs: 3 * HOUR,
                  source: "pd.csi.storage.gke.io",
                }),
              )
            }
          }
          const tpl = { ...obj.spec.template, metadata: { labels: { ...obj.spec.template.metadata.labels, "statefulset.kubernetes.io/pod-name": podName } } }
          pods.push(makePod(ctx, obj, tpl, podName, state, state === "Running" ? wAge - r.int(0, 12) * HOUR : 3 * HOUR))
        }
      } else {
        for (const node of ctx.nodes) {
          const pod = makePod(ctx, obj, obj.spec.template, `${obj.metadata.name}-${r.hash(5)}`, "Running", r.int(2, 20) * DAY)
          pod.spec.nodeName = node
          pods.push(pod)
        }
      }
      workloadStatus(obj, pods)
      out.push(...pods)

      for (const pod of pods) {
        const reason = pod.status.containerStatuses?.[0]?.state?.waiting?.reason
        if (reason === "CrashLoopBackOff") {
          out.push(
            makeEvent(ctx, pod, "Warning", "BackOff", `Back-off restarting failed container ${w.name} in pod ${pod.metadata.name}(${pod.metadata.uid})`, {
              count: pod.status.containerStatuses[0].restartCount * 4,
              ageMs: 40 * 1000,
              firstAgeMs: 80 * MIN,
            }),
            makeEvent(ctx, pod, "Normal", "Pulled", `Container image "${w.image}" already present on machine`, { count: pod.status.containerStatuses[0].restartCount, ageMs: 4 * MIN }),
          )
        } else if (reason === "ImagePullBackOff") {
          out.push(
            makeEvent(ctx, pod, "Warning", "Failed", `Failed to pull image "${w.image}": rpc error: code = NotFound desc = failed to pull and unpack image "${w.image}": not found`, {
              count: 12,
              ageMs: 3 * MIN,
              firstAgeMs: 50 * MIN,
            }),
            makeEvent(ctx, pod, "Normal", "BackOff", `Back-off pulling image "${w.image}"`, { count: 210, ageMs: 20 * 1000, firstAgeMs: 50 * MIN }),
          )
        } else if (pod.status.phase === "Pending" && !pod.spec.nodeName) {
          out.push(
            makeEvent(ctx, pod, "Warning", "FailedScheduling", pod.status.conditions[0].message, {
              count: r.int(10, 40),
              ageMs: 90 * 1000,
              firstAgeMs: 45 * MIN,
              source: "default-scheduler",
            }),
          )
        } else if (r.next() < 0.12) {
          out.push(makeEvent(ctx, pod, "Normal", "Started", `Started container ${w.name}`, { ageMs: r.int(1, 60) * MIN }))
        }
      }

      // A canary is served by its stable Deployment's Service.
      if (w.port && (w.app ?? w.name) === w.name) {
        const isIngress = w.name === "ingress-nginx-controller"
        const svc = makeService(ctx, ns.name, w.name, w.port, workloadLabels(ns.name, w.name, ns.team), wAge, isIngress ? "LoadBalancer" : "ClusterIP")
        out.push(svc, makeEndpointSlice(ctx, svc, pods))
      }
      if (w.kind === "Deployment" && w.port && ns.name !== "kube-system") {
        out.push({
          apiVersion: "v1",
          kind: "ConfigMap",
          metadata: meta(ctx, `${w.name}-config`, ns.name, wAge, { labels: { app: w.name } }),
          data: { LOG_LEVEL: c.spec.environment === "production" ? "info" : "debug", PORT: String(w.port), ENVIRONMENT: c.spec.environment },
        })
      }
      if (w.host) {
        out.push({
          apiVersion: "networking.k8s.io/v1",
          kind: "Ingress",
          metadata: meta(ctx, w.name, ns.name, wAge, {
            labels: { app: w.name },
            annotations: { "cert-manager.io/cluster-issuer": ["staging", "development"].includes(c.spec.environment) ? "letsencrypt-staging" : "letsencrypt-prod" },
          }),
          spec: {
            ingressClassName: "nginx",
            tls: [{ hosts: [w.host], secretName: `${w.name}-tls` }],
            rules: [{ host: w.host, http: { paths: [{ path: "/", pathType: "Prefix", backend: { service: { name: w.name, port: { name: "http" } } } }] } }],
          },
          status: { loadBalancer: { ingress: [{ ip: `34.${r.int(20, 160)}.${r.int(0, 255)}.${r.int(2, 254)}` }] } },
        })
      }
      if (nsNames.has("monitoring") && w.kind === "Deployment" && w.component === "api") {
        out.push({
          apiVersion: "monitoring.coreos.com/v1",
          kind: "ServiceMonitor",
          metadata: meta(ctx, w.name, ns.name, wAge, { labels: { app: w.name, release: "prometheus" } }),
          spec: { selector: { matchLabels: { app: w.name } }, endpoints: [{ port: "http", path: "/metrics", interval: "30s" }] },
        })
      }
    }
    // Teams' namespaces deny ingress by default, then let in their own pods and, for
    // what has a hostname, the ingress controller. Platform namespaces have none.
    if (ns.team) out.push(...networkPolicies(ctx, ns.name, ns.workloads, nsAge))
    // Product teams' namespaces that run pods have a quota; payments' is nearly used up on staging.
    const nsPods = out.filter((o) => o.kind === "Pod" && o.metadata.namespace === ns.name)
    if (ns.team?.startsWith("team-") && nsPods.length) out.push(resourceQuota(ctx, ns.name, nsPods, nsAge, ns.name === "payments" && c.spec.environment === "staging"))
    // On staging the last run failed, so the fleet has a failed Job to show.
    if (ns.name === "payments") out.push(...cronJobRuns(ctx, ns.name, nsAge, c.spec.environment === "staging"))
  }

  out.push(...certManagerObjects(c, ctx, out))
  out.push(...cnpgObjects(c, ctx))
  out.push(...pgoObjects(c, ctx))
  // After CloudNativePG: it routes to each Postgres cluster.
  out.push(...gatewayObjects(c, ctx, out))
  out.push(...traefikObjects(c, ctx, out))
  out.push(...esoObjects(c, ctx, out))
  out.push(...crossplaneObjects(c, ctx, FLEET))
  out.push(...githubObjects(c, ctx))
  // On its own random stream, after the nodes and the pods that wait for one.
  out.push(...karpenterObjects(c, ctx, out))
  // On its own random stream, after the pods that mount secrets.
  out.push(...secretsStoreObjects(c, ctx, out))
  out.push(...sealedSecretsObjects(c, ctx, out))
  // On its own random stream, after the workloads it scales.
  out.push(...kedaObjects(c, ctx, out))
  // On its own random stream, after the pods that ask for its sidecar or an agent, before what scrapes it.
  out.push(...otelObjects(c, ctx, out))
  // On its own random stream, after the pods its Services send to.
  out.push(...metallbObjects(c, ctx, out))
  // On its own random stream, after the claims it keeps and the pods that mount them.
  out.push(...longhornObjects(c, ctx, out))
  out.push(...clusterApiObjects(c, ctx))
  // On its own random stream, after the Services its triggers send to.
  out.push(...knativeObjects(c, ctx, out))
  // On its own random stream, after its operator's pod.
  out.push(...strimziObjects(c, ctx, out))
  // On its own random stream, after the nodes, the pods on them and the Services its Routes send to.
  out.push(...openshiftObjects(c, ctx, out))
  out.push(...olmObjects(c, ctx))
  // After ESO and CloudNativePG: it resolves their Secrets and monitors their clusters.
  out.push(...monitoringObjects(c, ctx, out))
  out.push(...rolloutObjects(c, ctx, out))
  out.push(...tektonObjects(c, ctx))
  out.push(...argoWorkflowObjects(c, ctx))
  // After everything that makes workloads, so each one is evaluated and reported.
  out.push(...kyvernoObjects(c, ctx, out))
  out.push(...gatekeeperObjects(c, ctx, out))
  out.push(...fluxObjects(c, ctx, out))
  out.push(...retainedVolumes(c, ctx))
  // Each on its own random stream, after what they read: volumes, workloads, pods, nodes.
  out.push(...snapshotObjects(c, ctx, out))
  out.push(...veleroObjects(c, ctx, out))
  out.push(...vpaObjects(c, ctx, out))
  out.push(...calicoObjects(c, ctx, out))
  out.push(...ciliumObjects(c, ctx, out))
  out.push(...istioObjects(c, ctx, out))
  // After all that runs pods, each of which it scans.
  out.push(...trivyObjects(c, ctx, out))
  return out
}

/**
 * A nightly CronJob and the Jobs it keeps (its last three successful runs, and
 * the failed one when `failLatest`), each with its pods. Its own random stream,
 * so it doesn't reshuffle what the cluster draws after it.
 */
function cronJobRuns(clusterCtx: BuildCtx, ns: string, nsAge: number, failLatest: boolean): K8sObject[] {
  const ctx: BuildCtx = { ...clusterCtx, r: rng(`${clusterCtx.cluster}/${ns}/jobs`) }
  const r = ctx.r
  const name = "ledger-reconcile"
  const labels = { app: name, team: "team-payments" }
  const podSpec = { restartPolicy: "Never", containers: [{ name: "reconcile", image: "ghcr.io/acme/payments-worker:3.8.2", args: ["reconcile-ledger"] }] }
  const cron: K8sObject = {
    apiVersion: "batch/v1",
    kind: "CronJob",
    metadata: meta(ctx, name, ns, nsAge, { labels }),
    spec: {
      schedule: "15 2 * * *",
      concurrencyPolicy: "Forbid",
      successfulJobsHistoryLimit: 3,
      failedJobsHistoryLimit: 1,
      jobTemplate: { spec: { backoffLimit: 2, template: { metadata: { labels }, spec: podSpec } } },
    },
    status: {},
  }
  const out: K8sObject[] = [cron]
  // Daily at 02:15: the latest run was some hours ago, the ones before a day apart each.
  const latest = r.int(6, 20) * HOUR
  const runs = [0, 1, 2, 3].map((k) => ({ age: latest + k * DAY, ok: !(failLatest && k === 0) })).slice(0, failLatest ? 4 : 3)
  for (const run of runs) {
    const jobName = `${name}-${Math.floor((Date.now() - run.age) / MIN)}`
    const job: K8sObject = {
      apiVersion: "batch/v1",
      kind: "Job",
      metadata: meta(ctx, jobName, ns, run.age, { labels: { ...labels, "batch.kubernetes.io/job-name": jobName }, ownerReferences: [ownerRef(cron)] }),
      spec: { backoffLimit: 2, completions: 1, parallelism: 1, template: { metadata: { labels: { ...labels, "batch.kubernetes.io/job-name": jobName } }, spec: podSpec } },
      status: {},
    }
    const uidLabel = { "batch.kubernetes.io/controller-uid": job.metadata.uid! }
    job.spec.selector = { matchLabels: uidLabel }
    Object.assign(job.spec.template.metadata.labels, uidLabel)
    const duration = r.int(2, 9) * MIN
    const started = ago(run.age)
    // A failed run is retried until its backoff limit: one pod per attempt.
    const attempts = run.ok ? 1 : job.spec.backoffLimit + 1
    for (let i = 0; i < attempts; i++) {
      const pod = makePod(ctx, job, job.spec.template, `${jobName}-${r.hash(5)}`, "Running", run.age - i * 2 * MIN)
      pod.spec.restartPolicy = "Never"
      const terminated = run.ok
        ? { exitCode: 0, reason: "Completed", startedAt: pod.metadata.creationTimestamp, finishedAt: ago(run.age - duration) }
        : { exitCode: 1, reason: "Error", startedAt: pod.metadata.creationTimestamp, finishedAt: ago(run.age - i * 2 * MIN - 40 * 1000) }
      pod.status.phase = run.ok ? "Succeeded" : "Failed"
      pod.status.conditions = pod.status.conditions.map((c: { type: string }) => (c.type === "Ready" || c.type === "ContainersReady" ? { ...c, status: "False", reason: "PodCompleted" } : c))
      pod.status.containerStatuses = pod.status.containerStatuses.map((s: object) => ({ ...s, ready: false, started: false, restartCount: 0, lastState: undefined, state: { terminated } }))
      out.push(pod)
    }
    job.status = run.ok
      ? { startTime: started, completionTime: ago(run.age - duration), succeeded: 1, conditions: [{ type: "Complete", status: "True", lastTransitionTime: ago(run.age - duration) }] }
      : {
          startTime: started,
          failed: attempts,
          conditions: [{ type: "Failed", status: "True", reason: "BackoffLimitExceeded", message: "Job has reached the specified backoff limit", lastTransitionTime: ago(run.age - attempts * 2 * MIN) }],
        }
    out.push(job)
    out.push(makeEvent(ctx, cron, "Normal", "SuccessfulCreate", `Created job ${jobName}`, { ageMs: run.age, source: "cronjob-controller" }))
    if (!run.ok) out.push(makeEvent(ctx, job, "Warning", "BackoffLimitExceeded", "Job has reached the specified backoff limit", { ageMs: run.age - attempts * 2 * MIN, source: "job-controller" }))
  }
  const succeeded = runs.find((x) => x.ok)
  cron.status = { active: [], lastScheduleTime: ago(latest), ...(succeeded ? { lastSuccessfulTime: ago(succeeded.age - 5 * MIN) } : {}) }
  return out
}

/**
 * Production clouds keep a `Retain` class for data that must outlive its
 * claim, and one volume whose claim was deleted is left Released. Last, so
 * the draws it takes don't reshuffle the rest of the cluster.
 */
function retainedVolumes(c: ClusterSeed, ctx: BuildCtx): K8sObject[] {
  if (c.spec.environment !== "production" || (c.spec.provider !== "gke" && c.spec.provider !== "eks")) return []
  const gke = c.spec.provider === "gke"
  const cls = gke ? "premium-rwo-retain" : "io2-retain"
  const ns = c.namespaces.find((n) => n.team)?.name ?? "default"
  return [
    {
      apiVersion: "storage.k8s.io/v1",
      kind: "StorageClass",
      metadata: meta(ctx, cls, undefined, (c.ageDays - 2) * DAY),
      provisioner: gke ? "pd.csi.storage.gke.io" : "ebs.csi.aws.com",
      parameters: gke ? { type: "pd-ssd" } : { type: "io2", iopsPerGB: "50" },
      reclaimPolicy: "Retain",
      volumeBindingMode: "WaitForFirstConsumer",
      allowVolumeExpansion: true,
    },
    {
      apiVersion: "v1",
      kind: "PersistentVolume",
      metadata: meta(ctx, `pvc-${ctx.r.hash(8)}-${ctx.r.hash(4)}-${ctx.r.hash(4)}-${ctx.r.hash(4)}-${ctx.r.hash(12)}`, undefined, 41 * DAY),
      spec: {
        capacity: { storage: "200Gi" },
        accessModes: ["ReadWriteOnce"],
        persistentVolumeReclaimPolicy: "Retain",
        storageClassName: cls,
        volumeMode: "Filesystem",
        claimRef: { kind: "PersistentVolumeClaim", namespace: ns, name: "data-search-legacy-0" },
      },
      status: { phase: "Released" },
    },
  ]
}

function resourceQuota(ctx: BuildCtx, ns: string, pods: K8sObject[], ageMs: number, tight: boolean): K8sObject {
  const requests = (resource: "cpu" | "memory") =>
    pods.flatMap((p) => p.spec?.containers ?? []).reduce((sum: number, c: { resources?: { requests?: Record<string, string> } }) => sum + (parseQuantity(c.resources?.requests?.[resource]) ?? 0), 0)
  const cpu = requests("cpu")
  const memory = requests("memory")
  const headroom = tight ? 1.08 : 2
  const Gi = 1024 ** 3
  return {
    apiVersion: "v1",
    kind: "ResourceQuota",
    metadata: meta(ctx, "team-quota", ns, ageMs),
    spec: { hard: { "requests.cpu": String(Math.ceil(cpu * headroom)), "requests.memory": `${Math.ceil((memory * headroom) / Gi)}Gi`, pods: String(Math.ceil(pods.length * headroom) + 2) } },
    status: {
      hard: { "requests.cpu": String(Math.ceil(cpu * headroom)), "requests.memory": `${Math.ceil((memory * headroom) / Gi)}Gi`, pods: String(Math.ceil(pods.length * headroom) + 2) },
      used: { "requests.cpu": `${Math.round(cpu * 1000)}m`, "requests.memory": `${Math.round(memory / 1024 ** 2)}Mi`, pods: String(pods.length) },
    },
  }
}

function networkPolicies(ctx: BuildCtx, ns: string, workloads: ClusterSeed["namespaces"][number]["workloads"], ageMs: number): K8sObject[] {
  const policy = (name: string, spec: Record<string, unknown>): K8sObject => ({ apiVersion: "networking.k8s.io/v1", kind: "NetworkPolicy", metadata: meta(ctx, name, ns, ageMs), spec })
  const fromNs = (name: string) => ({ namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": name } } })
  return [
    policy("default-deny-ingress", { podSelector: {}, policyTypes: ["Ingress"] }),
    policy("allow-same-namespace", { podSelector: {}, policyTypes: ["Ingress"], ingress: [{ from: [{ podSelector: {} }] }] }),
    ...workloads
      .filter((w) => w.host && w.port)
      .map((w) => policy(`allow-ingress-${w.name}`, { podSelector: { matchLabels: { app: w.name } }, policyTypes: ["Ingress"], ingress: [{ from: [fromNs("ingress-nginx")], ports: [{ protocol: "TCP", port: w.port }] }] })),
  ]
}

function workloadLabels(ns: string, name: string, team?: string) {
  return { app: name, "app.kubernetes.io/name": name, "app.kubernetes.io/part-of": ns, ...(team ? { team } : {}) }
}

// ------------------------------------------------------------------ hub-only objects

function clusterObjects(generated: Map<string, K8sObject[]>, unreachable: ReadonlySet<string>): K8sObject[] {
  const r = rng("clusters")
  return FLEET.map((c) => {
    const objs = generated.get(c.name) ?? []
    const nodes = objs.filter((o) => o.kind === "Node")
    const notReady = nodes.filter((n) => !n.status.conditions.some((x: { type: string; status: string }) => x.type === "Ready" && x.status === "True")).length
    return {
      apiVersion: `${IDP_GROUP}/${IDP_VERSION}`,
      kind: "Cluster",
      metadata: {
        name: c.name,
        uid: `cluster-${c.name}`,
        resourceVersion: String(r.int(1000, 99999)),
        creationTimestamp: ago(c.ageDays * DAY),
        labels: { "portal.kubernetic.com/environment": c.spec.environment, "portal.kubernetic.com/provider": c.spec.provider, "topology.kubernetes.io/region": c.spec.region },
      },
      // Where monitoring is, set up as onboarding would: kube-prometheus' Prometheus.
      spec: objs.some((o) => o.kind === "Service" && o.apiVersion === "v1" && o.metadata.namespace === "monitoring" && o.metadata.name === "prometheus-k8s")
        ? { ...c.spec, metrics: [{ name: "monitoring/prometheus-k8s", kind: "prometheus", default: true, service: { namespace: "monitoring", name: "prometheus-k8s", port: "http", scheme: "http" } }] }
        : // OpenShift's own: its querier, by its Route.
          c.spec.provider === "openshift"
          ? { ...c.spec, metrics: [{ name: "openshift-monitoring/thanos-querier", kind: "thanos", default: true, route: { namespace: "openshift-monitoring", name: "thanos-querier", host: `thanos-querier-openshift-monitoring.apps.${c.name}.acme.io` } }] }
          : c.spec,
      status: unreachable.has(c.name)
        ? {
            phase: "Unreachable",
            kubernetesVersion: c.version,
            nodeCount: c.pools.reduce((n, p) => n + p.count, 0),
            lastHeartbeat: ago(3 * HOUR + 12 * MIN),
            message: `Get "${c.spec.server}/version": dial tcp: lookup ${new URL(c.spec.server).hostname}: i/o timeout`,
          }
        : {
            phase: notReady ? "Degraded" : "Ready",
            kubernetesVersion: c.version,
            nodeCount: nodes.length,
            podCount: objs.filter((o) => o.kind === "Pod").length,
            lastHeartbeat: ago(r.int(3, 25) * 1000),
            ...(notReady ? { message: `${notReady} of ${nodes.length} nodes are NotReady` } : {}),
          },
    }
  })
}

/** Argo CD's per-resource health, as it reports it in `status.resources[].health`. */
function resourceHealth(o: K8sObject): string | undefined {
  switch (o.kind) {
    case "Deployment":
    case "StatefulSet":
    case "DaemonSet":
      return { Available: "Healthy", ScaledDown: "Healthy", Progressing: "Progressing" }[displayStatus(o) ?? ""] ?? "Degraded"
    case "Service":
    case "Ingress":
      return "Healthy"
    case "Cluster":
      // Argo CD's built-in health check for CloudNativePG clusters.
      if (!isCnpg(o)) return undefined
      return o.status?.phase === "Cluster in healthy state" ? "Healthy" : "Progressing"
    case "Prometheus":
    case "Alertmanager": {
      // Argo CD's built-in checks for Prometheus Operator's servers.
      if (parseApiVersion(o.apiVersion).group !== "monitoring.coreos.com") return undefined
      const available = o.status?.conditions?.find((c: { type: string }) => c.type === "Available")?.status
      return available === "True" ? "Healthy" : available ? "Degraded" : "Progressing"
    }
    case "Certificate":
      return o.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True") ? "Healthy" : "Degraded"
    case "ExternalSecret":
    case "PushSecret":
      // Argo CD's built-in checks for External Secrets.
      return o.status?.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True") ? "Healthy" : "Degraded"
    default:
      // Argo CD's built-in check for Crossplane's composite and managed resources.
      if (isManaged(o) || o.spec?.crossplane) {
        const c = (type: string) => o.status?.conditions?.find((x: { type: string }) => x.type === type)
        if (c("Synced")?.status === "False" || c("ResourcesSynced")?.status === "False") return "Degraded"
        return c("Ready")?.status === "True" ? "Healthy" : "Progressing"
      }
      return undefined
  }
}

/** `status.resources`: the top-level objects the application applied, with their sync and health. */
function appResources(objs: K8sObject[], ns: string, outOfSync: boolean) {
  const applied = appliedIn(objs, ns)
  // An out-of-sync app has drifted in its config: the first ConfigMap differs from git.
  const drifted = outOfSync ? applied.find((o) => o.kind === "ConfigMap") : undefined
  return applied.map((o) => {
    const { group, version } = parseApiVersion(o.apiVersion)
    const health = resourceHealth(o)
    return { group, version, kind: o.kind, namespace: ns, name: o.metadata.name, status: o === drifted ? "OutOfSync" : "Synced", ...(health ? { health: { status: health } } : {}) }
  })
}

/** `status.history`: the revisions an application deployed, the current one last. */
function deployments(r: ReturnType<typeof rng>, revision: string, finished: string, source: Record<string, string>) {
  return [2, 1, 0].map((back) => {
    const at = new Date(Date.parse(finished) - back * 3 * DAY).toISOString()
    return { id: 2 - back, revision: back ? sha(r) : revision, source, deployStartedAt: at, deployedAt: at, initiatedBy: back === 1 ? { username: "alex@acme.io" } : { automated: true } }
  })
}

const sha = (r: ReturnType<typeof rng>) => r.hash(40).replace(/[^a-f0-9]/g, (c) => "abcdef0123456789"[c.charCodeAt(0) % 16])

function argoApplications(generated: Map<string, K8sObject[]>, unreachable: ReadonlySet<string>): K8sObject[] {
  const r = rng("argocd")
  const apps: K8sObject[] = []
  const project = (ns: string) => {
    const team = ns.replace(/^infra-/, "")
    return ["storefront", "payments", "search"].includes(team) ? team : "platform"
  }
  const outOfSync = new Set(["storefront-prod-us", "monitoring-staging"])

  const add = (name: string, cluster: string, ns: string, path: string) => {
    const objs = generated.get(cluster) ?? []
    const seed = FLEET.find((c) => c.name === cluster)!
    const down = unreachable.has(cluster)
    const pods = objs.filter((o) => o.kind === "Pod" && o.metadata.namespace === ns)
    const broken = pods.filter((p) => !p.status.conditions?.some((c: { type: string; status: string }) => c.type === "Ready" && c.status === "True"))
    const crashing = broken.some((p) => ["CrashLoopBackOff", "ImagePullBackOff"].includes(p.status.containerStatuses?.[0]?.state?.waiting?.reason))
    const sync = down ? "Unknown" : outOfSync.has(name) ? "OutOfSync" : "Synced"
    const resources = appResources(objs, ns, sync === "OutOfSync")
    // Argo CD's mark on what it deployed: the application, and the object it is written for.
    for (const o of appliedIn(objs, ns)) {
      const id = `${name}:${parseApiVersion(o.apiVersion).group}/${o.kind}:${ns}/${o.metadata.name}`
      o.metadata.annotations = { ...o.metadata.annotations, "argocd.argoproj.io/tracking-id": id }
    }
    // Infrastructure apps have no pods: they are as healthy as their least healthy composite resource.
    const worst = (h: string) => ns.startsWith("infra-") && resources.some((x) => x.health?.status === h)
    const health = down ? "Unknown" : crashing || worst("Degraded") ? "Degraded" : broken.length || worst("Progressing") ? "Progressing" : "Healthy"
    const revision = sha(r)
    const finished = ago(r.int(5, 600) * MIN)
    const source = { repoURL: "https://github.com/acme/deploy.git", path, targetRevision: seed.spec.environment === "production" ? "release" : "main" }
    apps.push({
      apiVersion: "argoproj.io/v1alpha1",
      kind: "Application",
      metadata: {
        name,
        namespace: "argocd",
        uid: `argo-${name}`,
        resourceVersion: String(r.int(1000, 999999)),
        creationTimestamp: ago(r.int(20, 200) * DAY),
        labels: { "app.kubernetes.io/part-of": project(ns), "portal.kubernetic.com/cluster": cluster, "portal.kubernetic.com/environment": seed.spec.environment },
        // Team apps were created through the IDP's Argo CD form; the platform's own were bootstrapped by hand.
        ...(project(ns) !== "platform" ? { annotations: { "portal.kubernetic.com/form": "argocd-application" } } : {}),
        finalizers: ["resources-finalizer.argocd.argoproj.io"],
      },
      spec: {
        project: project(ns),
        source,
        destination: { name: cluster, namespace: ns },
        syncPolicy: sync === "OutOfSync" ? { syncOptions: ["CreateNamespace=true"] } : { automated: { prune: true, selfHeal: true }, syncOptions: ["CreateNamespace=true"] },
      },
      status: {
        sync: { status: sync, revision, comparedTo: { source: { repoURL: "https://github.com/acme/deploy.git", path } } },
        health: { status: health, ...(health === "Degraded" ? { message: "Deployment has not reached minimum availability" } : {}) },
        operationState: down
          ? { phase: "Error", message: `failed to connect to cluster ${cluster}: i/o timeout`, startedAt: ago(3 * HOUR), finishedAt: ago(3 * HOUR) }
          : { phase: "Succeeded", message: "successfully synced (all tasks run)", startedAt: finished, finishedAt: finished, syncResult: { revision, resources: resources.map(({ health: _h, ...x }) => ({ ...x, status: "Synced", syncPhase: "Sync", message: `${x.kind.toLowerCase()}/${x.name} configured` })) } },
        ...(down ? {} : { history: deployments(rng(`argocd/${name}`), revision, finished, source) }),
        summary: { images: [...new Set(pods.map((p) => p.spec.containers[0].image))] },
        resources,
        reconciledAt: ago(r.int(1, 3) * MIN),
        ...(down ? { conditions: [{ type: "ComparisonError", message: `Failed to load live state: failed to get cluster info for "${seed.spec.server}": i/o timeout` }] } : {}),
      },
    })
  }

  for (const c of FLEET) {
    const short = shortName(c.name)
    for (const ns of c.namespaces) {
      if (["kube-system", "argocd", "cert-manager", "ingress-nginx", "flux-system", "cnpg-system", "postgres-operator", "external-secrets", "kyverno", GATEKEEPER_NS, TRIVY_NS, ROLLOUTS_NS, ARGO_WORKFLOWS_NS, TEKTON_NS, OTEL_OPERATOR_NS, OTEL_NS, METALLB_NS, LONGHORN_NS, STRIMZI_NS, STREAMING_NS, ...CAPI_NAMESPACES, KNATIVE_SERVING_NS, KNATIVE_EVENTING_NS, KOURIER_NS, KNATIVE_APPS_NS, "crossplane-system", "keda", VELERO_NS].includes(ns.name) || ns.name.startsWith("openshift-")) continue
      if (ns.name === "kubernetic-system") add("kubernetic", c.name, ns.name, "platform/kubernetic")
      // Each team's composite resources, from its folder in the deploy repo.
      else if (ns.name.startsWith("infra-")) add(ns.name, c.name, ns.name, `infra/${ns.name.slice("infra-".length)}`)
      else add(`${ns.name}-${short}`, c.name, ns.name, `apps/${ns.name}/overlays/${short}`)
    }
    if (c.namespaces.some((n) => n.name === "cert-manager")) add(`platform-addons-${short}`, c.name, "cert-manager", `platform/addons/overlays/${short}`)
  }
  const projects = ["platform", "storefront", "payments", "search"].map<K8sObject>((p) => ({
    apiVersion: "argoproj.io/v1alpha1",
    kind: "AppProject",
    metadata: { name: p, namespace: "argocd", uid: `argo-project-${p}`, creationTimestamp: ago(300 * DAY) },
    spec: {
      description: p === "platform" ? "Cluster add-ons owned by the platform team" : `Applications owned by team-${p}`,
      sourceRepos: ["https://github.com/acme/deploy.git"],
      destinations: p === "platform" ? [{ name: "*", namespace: "*" }] : [{ name: "*", namespace: p }, { name: HUB_CLUSTER, namespace: `infra-${p}` }],
      clusterResourceWhitelist: p === "platform" ? [{ group: "*", kind: "*" }] : [{ group: "", kind: "Namespace" }],
      // Payments ships itself, but not to production over the weekend.
      ...(p === "payments"
        ? {
            roles: [{ name: "deployer", description: "Syncs the team's applications", groups: ["team-payments"], policies: ["p, proj:payments:deployer, applications, sync, payments/*, allow"] }],
            syncWindows: [{ kind: "deny", schedule: "0 18 * * 5", duration: "60h", timeZone: "Europe/Athens", applications: ["payments-prod-*"], manualSync: true }],
          }
        : {}),
    },
  }))
  // Search's applications are one template, an application for each cluster it runs on.
  const ofSearch = apps.filter((a) => a.spec.project === "search" && a.spec.destination.namespace === "search")
  const allGenerated = "All applications have been generated successfully"
  const set: K8sObject = {
    apiVersion: "argoproj.io/v1alpha1",
    kind: "ApplicationSet",
    metadata: { name: "search", namespace: "argocd", uid: "argo-set-search", creationTimestamp: ago(220 * DAY) },
    spec: {
      goTemplate: true,
      generators: [{ clusters: { selector: { matchLabels: { "acme.io/search": "true" } } } }],
      template: {
        metadata: { name: "search-{{.nameNormalized}}" },
        spec: { project: "search", source: { repoURL: "https://github.com/acme/deploy.git", path: "apps/search/overlays/{{.nameNormalized}}", targetRevision: "main" }, destination: { name: "{{.name}}", namespace: "search" } },
      },
    },
    status: {
      conditions: [
        { type: "ErrorOccurred", status: "False", reason: "ApplicationSetUpToDate", message: allGenerated, lastTransitionTime: ago(9 * DAY) },
        { type: "ParametersGenerated", status: "True", reason: "ParametersGenerated", message: "All parameters have been generated successfully", lastTransitionTime: ago(9 * DAY) },
        { type: "ResourcesUpToDate", status: "True", reason: "ApplicationSetUpToDate", message: allGenerated, lastTransitionTime: ago(9 * DAY) },
      ],
      resources: ofSearch.map((a) => ({ group: "argoproj.io", version: "v1alpha1", kind: "Application", namespace: "argocd", name: a.metadata.name, health: {} })),
    },
  }
  for (const a of ofSearch) {
    a.metadata.ownerReferences = [{ apiVersion: "argoproj.io/v1alpha1", kind: "ApplicationSet", name: "search", uid: "argo-set-search", controller: true }]
    delete a.metadata.annotations
  }
  return [...apps, set, ...projects]
}

/**
 * Builds every cluster's objects. IDP custom resources are added by the server
 * from YAML. The clusters `unreachable` names hold nothing, and what the hub
 * says of them (their `Cluster`, the Argo CD apps deploying there) says so.
 */
export function generateFleet(unreachable: ReadonlySet<string> = new Set()): Map<string, K8sObject[]> {
  const generated = new Map<string, K8sObject[]>()
  for (const c of FLEET) generated.set(c.name, unreachable.has(c.name) ? [] : generateCluster(c))
  const hub = generated.get(HUB_CLUSTER)!
  hub.push(...clusterObjects(generated, unreachable), ...argoApplications(generated, unreachable))
  return generated
}
