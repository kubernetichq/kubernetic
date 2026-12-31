// The fake fleet: seven clusters, a handful of product teams, and the usual
// platform add-ons. Calico runs prod-us's network, where Karpenter launches the nodes, Cilium staging's and dev's,
// and Istio meshes prod-eu. One is an OpenShift, part way through an update. A few things are deliberately broken so the UI has
// something to show: a crash-looping worker, an unschedulable pod, a pending
// volume and an image that doesn't exist. Every cluster answers and every node
// is Ready, so no screen opens on a cluster warning; a story that is about an
// unreachable cluster says so (`FakeBackendConfig.unreachable`).

import type { ClusterSpec } from "../../idp"
import type { WorkloadSeed } from "../objects"
import { PACKAGES, revisionOf } from "./crossplane"

export interface NamespaceSeed {
  name: string
  team?: string
  workloads: WorkloadSeed[]
}

export interface NodePoolSeed {
  name: string
  count: number
  instanceType: string
  cpu: number
  memoryGi: number
}

export interface ClusterSeed {
  name: string
  spec: ClusterSpec
  version: string
  ageDays: number
  pools: NodePoolSeed[]
  notReadyNodes?: number
  namespaces: NamespaceSeed[]
}

const img = (repo: string, tag: string) => `ghcr.io/acme/${repo}:${tag}`

// ---------------------------------------------------------------- namespaces

const kubeSystem = (daemonImage = "registry.k8s.io/kube-proxy:v1.33.4", more: WorkloadSeed[] = []): NamespaceSeed => ({
  name: "kube-system",
  workloads: [
    { name: "coredns", kind: "Deployment", image: "registry.k8s.io/coredns/coredns:v1.12.1", replicas: 2, port: 53, cpu: "100m", memory: "70Mi" },
    { name: "metrics-server", kind: "Deployment", image: "registry.k8s.io/metrics-server/metrics-server:v0.8.0", replicas: 1, port: 10250, cpu: "100m", memory: "200Mi" },
    { name: "kube-proxy", kind: "DaemonSet", image: daemonImage, cpu: "100m", memory: "64Mi" },
    ...more,
  ],
})

/** Cilium as the CNI, in kube-system beside kube-proxy (see `cilium.ts`). */
const cilium = (operators: number): WorkloadSeed[] => [
  { name: "cilium", kind: "DaemonSet", image: "quay.io/cilium/cilium:v1.18.2", port: 9962, component: "agent", cpu: "100m", memory: "512Mi" },
  { name: "cilium-operator", kind: "Deployment", image: "quay.io/cilium/operator-generic:v1.18.2", replicas: operators, port: 9963, component: "operator", cpu: "50m", memory: "128Mi" },
]

/** Karpenter, in kube-system as its guide installs it on EKS (see `karpenter.ts`). */
const karpenter: WorkloadSeed = { name: "karpenter", kind: "Deployment", image: "public.ecr.aws/karpenter/controller:1.16.0", replicas: 2, port: 8080, component: "controller", cpu: "1", memory: "1Gi", labels: { "app.kubernetes.io/name": "karpenter", "app.kubernetes.io/instance": "karpenter" } }

/** Sealed Secrets, where its chart's guide puts it (see `sealedSecrets.ts`). */
const sealedSecrets: WorkloadSeed = { name: "sealed-secrets-controller", kind: "Deployment", image: "docker.io/bitnami/sealed-secrets-controller:0.41.2", replicas: 1, port: 8080, component: "controller", cpu: "50m", memory: "64Mi", labels: { "app.kubernetes.io/name": "sealed-secrets", "app.kubernetes.io/instance": "sealed-secrets" } }

/** Calico by the Tigera operator: the CNI and network policy, and its API server (see `calico.ts`). */
const calico: NamespaceSeed[] = [
  { name: "tigera-operator", workloads: [{ name: "tigera-operator", kind: "Deployment", image: "quay.io/tigera/operator:v1.40.0", replicas: 1, component: "operator", cpu: "50m", memory: "128Mi" }] },
  {
    name: "calico-system",
    workloads: [
      { name: "calico-node", kind: "DaemonSet", image: "quay.io/calico/node:v3.30.3", port: 9091, component: "node", cpu: "250m", memory: "256Mi" },
      { name: "calico-typha", kind: "Deployment", image: "quay.io/calico/typha:v3.30.3", replicas: 2, port: 5473, component: "typha", cpu: "100m", memory: "128Mi" },
      { name: "calico-kube-controllers", kind: "Deployment", image: "quay.io/calico/kube-controllers:v3.30.3", replicas: 1, port: 9094, component: "kube-controllers", cpu: "50m", memory: "64Mi" },
    ],
  },
  { name: "calico-apiserver", workloads: [{ name: "calico-apiserver", kind: "Deployment", image: "quay.io/calico/apiserver:v3.30.3", replicas: 2, port: 5443, component: "apiserver", cpu: "50m", memory: "128Mi" }] },
]

/** Istio's control plane and ingress gateway (see `istio.ts`). */
const istioSystem: NamespaceSeed = {
  name: "istio-system",
  workloads: [
    { name: "istiod", kind: "Deployment", image: "docker.io/istio/pilot:1.27.1", replicas: 2, port: 15012, component: "pilot", cpu: "500m", memory: "2Gi", labels: { istio: "pilot" } },
    { name: "istio-ingressgateway", kind: "Deployment", image: "docker.io/istio/proxyv2:1.27.1", replicas: 3, port: 8443, component: "ingressgateway", cpu: "100m", memory: "128Mi", labels: { istio: "ingressgateway" } },
  ],
}

const ingressNginx: NamespaceSeed = {
  name: "ingress-nginx",
  team: "platform",
  workloads: [{ name: "ingress-nginx-controller", kind: "Deployment", image: "registry.k8s.io/ingress-nginx/controller:v1.13.2", replicas: 2, port: 80, component: "controller" }],
}

/** Envoy Gateway, where the apps are moving off ingress-nginx onto Gateway API (see `gateway.ts`). */
const envoyGateway: NamespaceSeed = {
  name: "envoy-gateway-system",
  team: "platform",
  workloads: [
    { name: "envoy-gateway", kind: "Deployment", image: "docker.io/envoyproxy/gateway:v1.7.0", replicas: 1, port: 18000, component: "controller", cpu: "100m", memory: "256Mi" },
    { name: "envoy-envoy-gateway-system-main", kind: "Deployment", image: "docker.io/envoyproxy/envoy:distroless-v1.37.0", replicas: 2, port: 10080, component: "proxy", cpu: "100m", memory: "128Mi" },
  ],
}

/** Traefik, which staging tries beside ingress-nginx (see `traefik.ts`). */
const traefik: NamespaceSeed = {
  name: "traefik",
  team: "platform",
  workloads: [{ name: "traefik", kind: "Deployment", image: "docker.io/traefik:v3.5.3", replicas: 2, port: 8000, component: "proxy", cpu: "100m", memory: "128Mi" }],
}

const certManager: NamespaceSeed = {
  name: "cert-manager",
  team: "platform",
  workloads: [
    { name: "cert-manager", kind: "Deployment", image: "quay.io/jetstack/cert-manager-controller:v1.18.2", replicas: 1, port: 9402, component: "controller" },
    { name: "cert-manager-webhook", kind: "Deployment", image: "quay.io/jetstack/cert-manager-webhook:v1.18.2", replicas: 1, port: 10250, component: "webhook" },
    { name: "cert-manager-cainjector", kind: "Deployment", image: "quay.io/jetstack/cert-manager-cainjector:v1.18.2", replicas: 1, component: "cainjector" },
  ],
}

/** What `flux bootstrap` labels all it installs, which `flux check` finds it by. */
export const PART_OF_FLUX = { "app.kubernetes.io/part-of": "flux", "app.kubernetes.io/version": "v2.10.2" }

/** Flux bootstraps every cluster's platform layer from the fleet repo; Argo CD delivers the apps. */
const fluxSystem: NamespaceSeed = {
  name: "flux-system",
  team: "platform",
  workloads: [
    { name: "source-controller", kind: "Deployment", image: "ghcr.io/fluxcd/source-controller:v1.10.3", replicas: 1, port: 9090, component: "source-controller", labels: PART_OF_FLUX },
    { name: "kustomize-controller", kind: "Deployment", image: "ghcr.io/fluxcd/kustomize-controller:v1.10.3", replicas: 1, component: "kustomize-controller", labels: PART_OF_FLUX },
    { name: "helm-controller", kind: "Deployment", image: "ghcr.io/fluxcd/helm-controller:v1.7.3", replicas: 1, component: "helm-controller", labels: PART_OF_FLUX },
    { name: "notification-controller", kind: "Deployment", image: "ghcr.io/fluxcd/notification-controller:v1.10.2", replicas: 1, port: 9292, component: "notification-controller", labels: PART_OF_FLUX },
  ],
}

/** CloudNativePG's operator; the Postgres clusters themselves live with their teams (see `cnpg.ts`). */
const cnpgSystem: NamespaceSeed = {
  name: "cnpg-system",
  team: "platform",
  workloads: [{ name: "cnpg-controller-manager", kind: "Deployment", image: "ghcr.io/cloudnative-pg/cloudnative-pg:1.27.1", replicas: 1, port: 9443, component: "manager", cpu: "100m", memory: "200Mi" }],
}

/** Crunchy Data's Postgres Operator (PGO), which the search team's Postgres clusters run on (see `crunchy.ts`). */
const pgoSystem: NamespaceSeed = {
  name: "postgres-operator",
  team: "platform",
  workloads: [{ name: "pgo", kind: "Deployment", image: "registry.developers.crunchydata.com/crunchydata/postgres-operator:ubi9-5.8.2-0", replicas: 1, port: 8443, component: "pgo", cpu: "100m", memory: "128Mi" }],
}

/** Velero: backs up the cluster's objects and volumes to object storage (see `velero.ts`). */
const velero: NamespaceSeed = {
  name: "velero",
  team: "platform",
  workloads: [
    { name: "velero", kind: "Deployment", image: "velero/velero:v1.18.2", replicas: 1, port: 8085, component: "server", labels: { component: "velero" }, cpu: "500m", memory: "128Mi" },
    { name: "node-agent", kind: "DaemonSet", image: "velero/velero:v1.18.2", port: 8085, component: "node-agent", cpu: "50m", memory: "64Mi" },
  ],
}

/** External Secrets Operator: syncs Secrets from the cloud's secret manager and Vault (see `eso.ts`). */
const externalSecrets: NamespaceSeed = {
  name: "external-secrets",
  team: "platform",
  workloads: [
    { name: "external-secrets", kind: "Deployment", image: "ghcr.io/external-secrets/external-secrets:v0.19.2", replicas: 1, port: 8080, component: "controller", cpu: "50m", memory: "128Mi" },
    { name: "external-secrets-webhook", kind: "Deployment", image: "ghcr.io/external-secrets/external-secrets:v0.19.2", replicas: 1, port: 10250, component: "webhook" },
    { name: "external-secrets-cert-controller", kind: "Deployment", image: "ghcr.io/external-secrets/external-secrets:v0.19.2", replicas: 1, component: "cert-controller" },
  ],
}

/** KEDA, as its chart installs it: the operator, the metrics server HPAs read, the webhooks; and its HTTP add-on's proxy, where a cluster tries it (see `keda.ts`). */
const keda = (http = false): NamespaceSeed => ({
  name: "keda",
  team: "platform",
  // Labelled as their charts label them, which is how the KEDA page finds them.
  workloads: ([
    { name: "keda-operator", kind: "Deployment", image: "ghcr.io/kedacore/keda:2.21.2", replicas: 1, port: 8080, component: "operator", cpu: "100m", memory: "100Mi" },
    { name: "keda-operator-metrics-apiserver", kind: "Deployment", image: "ghcr.io/kedacore/keda-metrics-apiserver:2.21.2", replicas: 1, port: 6443, component: "operator", cpu: "100m", memory: "100Mi" },
    { name: "keda-admission-webhooks", kind: "Deployment", image: "ghcr.io/kedacore/keda-admission-webhooks:2.21.2", replicas: 1, port: 9443, component: "operator", cpu: "100m", memory: "100Mi" },
    ...(http
      ? ([
          { name: "keda-add-ons-http-interceptor", kind: "Deployment", image: "ghcr.io/kedacore/http-add-on-interceptor:0.16.1", replicas: 3, port: 8080, component: "interceptor", cpu: "250m", memory: "20Mi" },
          { name: "keda-add-ons-http-external-scaler", kind: "Deployment", image: "ghcr.io/kedacore/http-add-on-scaler:0.16.1", replicas: 1, port: 9090, component: "scaler", cpu: "250m", memory: "20Mi" },
          { name: "keda-add-ons-http-controller-manager", kind: "Deployment", image: "ghcr.io/kedacore/http-add-on-operator:0.16.1", replicas: 1, component: "operator", cpu: "250m", memory: "20Mi" },
        ] as WorkloadSeed[])
      : []),
  ] as WorkloadSeed[]).map((w) => ({ ...w, labels: { "app.kubernetes.io/part-of": w.name.startsWith("keda-add-ons") ? "keda-add-ons-http" : "keda-operator" } })),
})

/** Argo Rollouts' controller (see `rollouts.ts`), labelled as its chart does. */
const argoRollouts = (replicas: number): NamespaceSeed => ({
  name: "argo-rollouts",
  team: "platform",
  workloads: [
    { name: "argo-rollouts", kind: "Deployment", image: "quay.io/argoproj/argo-rollouts:v1.11.0", replicas, port: 8090, cpu: "100m", memory: "128Mi", labels: { "app.kubernetes.io/component": "rollouts-controller", "app.kubernetes.io/name": "argo-rollouts" } },
  ],
})

/** Argo Workflows (see `argoWorkflows.ts`), labelled as its manifests do. */
const argoWorkflows: NamespaceSeed = {
  name: "argo",
  team: "platform",
  workloads: [
    { name: "workflow-controller", kind: "Deployment", image: "quay.io/argoproj/workflow-controller:v4.1.8", replicas: 1, port: 9090, cpu: "100m", memory: "128Mi", labels: { app: "workflow-controller" } },
    { name: "argo-server", kind: "Deployment", image: "quay.io/argoproj/argocli:v4.1.8", replicas: 1, port: 2746, cpu: "50m", memory: "64Mi", labels: { app: "argo-server" } },
  ],
}

/** Tekton Pipelines (see `tekton.ts`), labelled as its manifests do. */
const tekton: NamespaceSeed = {
  name: "tekton-pipelines",
  team: "platform",
  workloads: (["controller", "webhook", "events"] as const).map((component) => ({
    name: component === "events" ? "tekton-events-controller" : `tekton-pipelines-${component}`,
    kind: "Deployment",
    image: `ghcr.io/tektoncd/pipeline/${component}:v1.20.0`,
    replicas: 1,
    port: component === "webhook" ? 8443 : 9090,
    cpu: "100m",
    memory: "100Mi",
    labels: { "app.kubernetes.io/name": component, "app.kubernetes.io/component": component, "app.kubernetes.io/part-of": "tekton-pipelines" },
  })),
}

/** Trivy Operator, which scans what runs (see `trivy.ts`). */
const trivy: NamespaceSeed = {
  name: "trivy-system",
  team: "platform",
  workloads: [{ name: "trivy-operator", kind: "Deployment", image: "mirror.gcr.io/aquasec/trivy-operator:0.37.0", replicas: 1, port: 8080, cpu: "100m", memory: "256Mi" }],
}

/** OPA Gatekeeper: its webhook and its audit (see `gatekeeper.ts`), labelled as its chart does. */
const gatekeeper = (webhooks: number): NamespaceSeed => ({
  name: "gatekeeper-system",
  team: "platform",
  workloads: (
    [
      { name: "gatekeeper-controller-manager", replicas: webhooks, labels: { "control-plane": "controller-manager", "gatekeeper.sh/operation": "webhook" } },
      { name: "gatekeeper-audit", replicas: 1, labels: { "control-plane": "audit-controller", "gatekeeper.sh/operation": "audit" } },
    ] as Pick<WorkloadSeed, "name" | "replicas" | "labels">[]
  ).map((w) => ({ ...w, kind: "Deployment", image: "openpolicyagent/gatekeeper:v3.24.0", port: 8443, cpu: "100m", memory: "512Mi", labels: { ...w.labels, "gatekeeper.sh/system": "yes", "app.kubernetes.io/name": "gatekeeper" } })),
})

/** Knative: Serving with Kourier in front of it, Eventing with its in-memory channel, and the storefront's namespace that uses both (see `knative.ts`). */
const knative: NamespaceSeed[] = [
  ...(
    [
      ["knative-serving", "1.24.2", "serving", ["activator", "autoscaler", "controller", "webhook", "net-kourier-controller"]],
      ["knative-eventing", "1.24.1", "eventing", ["eventing-controller", "eventing-webhook", "imc-controller", "imc-dispatcher", "mt-broker-controller", "mt-broker-filter", "mt-broker-ingress"]],
    ] as [string, string, string, string[]][]
  ).map(([name, version, project, deployments]): NamespaceSeed => ({
    name,
    team: "platform",
    workloads: deployments.map((d) => ({
      name: d,
      kind: "Deployment",
      image: `gcr.io/knative-releases/knative.dev/${d.startsWith("net-") ? "net-kourier" : project}/cmd/${d}:v${version}`,
      replicas: 1,
      port: 9090,
      cpu: "100m",
      memory: "100Mi",
      labels: { "app.kubernetes.io/name": name, "app.kubernetes.io/component": d, "app.kubernetes.io/version": version },
    })),
  })),
  { name: "kourier-system", team: "platform", workloads: [{ name: "3scale-kourier-gateway", kind: "Deployment", image: "docker.io/envoyproxy/envoy:v1.36-latest", replicas: 1, port: 8080, cpu: "200m", memory: "200Mi" }] },
  { name: "shop-events", team: "team-storefront", workloads: [{ name: "order-log", kind: "Deployment", image: "ghcr.io/acme/order-log:1.2.0", replicas: 1, port: 8080, cpu: "50m", memory: "64Mi" }] },
]

/** The OpenTelemetry Operator, labelled as its chart does; the collectors it runs are in `observability` (see `opentelemetry.ts`). */
const opentelemetry: NamespaceSeed[] = [
  {
    name: "opentelemetry-operator-system",
    team: "platform",
    workloads: [
      {
        name: "opentelemetry-operator",
        kind: "Deployment",
        image: "ghcr.io/open-telemetry/opentelemetry-operator/opentelemetry-operator:0.165.0",
        replicas: 1,
        port: 8443,
        cpu: "100m",
        memory: "128Mi",
        labels: { "app.kubernetes.io/name": "opentelemetry-operator", "app.kubernetes.io/component": "controller-manager" },
      },
    ],
  },
  { name: "observability", team: "platform", workloads: [] },
]
/** What asks the operator for its sidecar, and for Node.js' agent. */
const OTEL_SIDECAR = { "sidecar.opentelemetry.io/inject": "true" }
const OTEL_NODEJS = { "instrumentation.opentelemetry.io/inject-nodejs": "true" }

/** MetalLB, as its chart installs it: the controller that gives addresses, and on each node a speaker that announces them and FRR for its BGP sessions (see `metallb.ts`). */
const metallb: NamespaceSeed = {
  name: "metallb-system",
  team: "platform",
  workloads: [
    { name: "metallb-controller", kind: "Deployment", image: "quay.io/metallb/controller:v0.16.2", replicas: 1, cpu: "50m", memory: "64Mi", labels: { "app.kubernetes.io/name": "metallb", "app.kubernetes.io/component": "controller" } },
    { name: "metallb-speaker", kind: "DaemonSet", image: "quay.io/metallb/speaker:v0.16.2", cpu: "50m", memory: "64Mi", labels: { "app.kubernetes.io/name": "metallb", "app.kubernetes.io/component": "speaker" } },
    { name: "metallb-frr-k8s", kind: "DaemonSet", image: "quay.io/metallb/frr-k8s:v0.0.27", cpu: "50m", memory: "128Mi", labels: { "app.kubernetes.io/name": "frr-k8s", "app.kubernetes.io/component": "frr-k8s" } },
  ],
}

/** Strimzi: its operator, and the namespace of the Kafka clusters it runs (see `strimzi.ts`). */
const strimzi: NamespaceSeed[] = [
  { name: "strimzi", team: "platform", workloads: [{ name: "strimzi-cluster-operator", kind: "Deployment", image: "quay.io/strimzi/operator:1.4.0", replicas: 1, port: 8080, cpu: "200m", memory: "384Mi" }] },
  { name: "streaming", team: "data-platform", workloads: [] },
]

/** Longhorn, as its chart installs it: a manager and a CSI plugin on each node, and the instance manager its engines and replicas run in (see `longhorn.ts`). */
const longhorn: NamespaceSeed = {
  name: "longhorn-system",
  team: "platform",
  workloads: [
    { name: "longhorn-manager", kind: "DaemonSet", image: "docker.io/longhornio/longhorn-manager:v1.13.1", cpu: "100m", memory: "256Mi" },
    { name: "instance-manager", kind: "DaemonSet", image: "docker.io/longhornio/longhorn-instance-manager:v1.13.1", cpu: "250m", memory: "256Mi" },
    { name: "longhorn-csi-plugin", kind: "DaemonSet", image: "docker.io/longhornio/longhorn-manager:v1.13.1", cpu: "50m", memory: "64Mi" },
    { name: "longhorn-driver-deployer", kind: "Deployment", image: "docker.io/longhornio/longhorn-manager:v1.13.1", replicas: 1, cpu: "50m", memory: "64Mi" },
    { name: "longhorn-ui", kind: "Deployment", image: "docker.io/longhornio/longhorn-ui:v1.13.1", replicas: 1, cpu: "50m", memory: "64Mi" },
    { name: "csi-attacher", kind: "Deployment", image: "docker.io/longhornio/csi-attacher:v4.10.0", replicas: 1, cpu: "10m", memory: "32Mi" },
    { name: "csi-provisioner", kind: "Deployment", image: "docker.io/longhornio/csi-provisioner:v5.3.0", replicas: 1, cpu: "10m", memory: "32Mi" },
  ],
}

/** Cluster API, as `clusterctl init --infrastructure vsphere` installs it, and where the clusters it runs are (see `clusterapi.ts`). */
const clusterApi: NamespaceSeed[] = [
  ...([
    ["capi-system", "capi-controller-manager", "registry.k8s.io/cluster-api/cluster-api-controller:v1.15.1"],
    ["capi-kubeadm-bootstrap-system", "capi-kubeadm-bootstrap-controller-manager", "registry.k8s.io/cluster-api/kubeadm-bootstrap-controller:v1.15.1"],
    ["capi-kubeadm-control-plane-system", "capi-kubeadm-control-plane-controller-manager", "registry.k8s.io/cluster-api/kubeadm-control-plane-controller:v1.15.1"],
    ["capv-system", "capv-controller-manager", "registry.k8s.io/cluster-api-vsphere/cluster-api-vsphere-controller:v1.15.0"],
  ] as const).map(([name, workload, image]): NamespaceSeed => ({ name, workloads: [{ name: workload, kind: "Deployment", image, replicas: 1, cpu: "50m", memory: "128Mi" }] })),
  { name: "workload-clusters", team: "platform", workloads: [] },
]

/** Kyverno: admission and background policy checks, reported per resource (see `kyverno.ts`). */
const kyverno = (admissionReplicas: number): NamespaceSeed => ({
  name: "kyverno",
  team: "platform",
  workloads: [
    { name: "kyverno-admission-controller", kind: "Deployment", image: "ghcr.io/kyverno/kyverno:v1.15.2", replicas: admissionReplicas, port: 9443, component: "admission-controller", cpu: "100m", memory: "384Mi" },
    { name: "kyverno-background-controller", kind: "Deployment", image: "ghcr.io/kyverno/background-controller:v1.15.2", replicas: 1, port: 9443, component: "background-controller", cpu: "100m", memory: "128Mi" },
    { name: "kyverno-cleanup-controller", kind: "Deployment", image: "ghcr.io/kyverno/cleanup-controller:v1.15.2", replicas: 1, port: 9443, component: "cleanup-controller", cpu: "100m", memory: "128Mi" },
    { name: "kyverno-reports-controller", kind: "Deployment", image: "ghcr.io/kyverno/reports-controller:v1.15.2", replicas: 1, port: 9443, component: "reports-controller", cpu: "100m", memory: "256Mi" },
  ],
})

/** Crossplane on the hub, with a Deployment per package revision (see `crossplane.ts`). */
const crossplaneSystem: NamespaceSeed = {
  name: "crossplane-system",
  team: "platform",
  workloads: [
    { name: "crossplane", kind: "Deployment", image: "xpkg.crossplane.io/crossplane/crossplane:v2.2.1", replicas: 1, port: 9443, component: "cloud-infrastructure-controller", cpu: "100m", memory: "512Mi" },
    { name: "crossplane-rbac-manager", kind: "Deployment", image: "xpkg.crossplane.io/crossplane/crossplane:v2.2.1", replicas: 1, component: "rbac-manager", cpu: "50m", memory: "128Mi" },
    ...PACKAGES.map<WorkloadSeed>((p) => ({
      name: revisionOf(p),
      kind: "Deployment",
      image: p.pkg,
      replicas: 1,
      port: p.kind === "Function" ? 9443 : 8080,
      component: p.kind.toLowerCase(),
      cpu: "50m",
      memory: "256Mi",
      // What Crossplane labels a package's pods with; how its Logs tab finds them.
      labels: { "pkg.crossplane.io/revision": revisionOf(p), [`pkg.crossplane.io/${p.kind.toLowerCase()}`]: p.name },
    })),
  ],
}

/** Where each team keeps its Crossplane composite resources on the hub. */
const infra = (team: string): NamespaceSeed => ({ name: `infra-${team}`, team: team === "platform" ? "platform" : `team-${team}`, workloads: [] })

/**
 * Prometheus Operator and grafana-operator, and what they run: the StatefulSets
 * and the Grafana Deployment are owned by their resources (see `monitoring.ts`).
 */
const monitoring = (prometheusReplicas: number, storage = "200Gi", opts: { unschedulable?: boolean } = {}): NamespaceSeed => ({
  name: "monitoring",
  team: "platform",
  workloads: [
    { name: "prometheus-operator", kind: "Deployment", image: "quay.io/prometheus-operator/prometheus-operator:v0.85.0", replicas: 1, port: 8080, component: "controller", cpu: "100m", memory: "128Mi" },
    {
      name: "prometheus-k8s",
      kind: "StatefulSet",
      image: "quay.io/prometheus/prometheus:v3.5.0",
      replicas: prometheusReplicas,
      port: 9090,
      storage,
      component: "prometheus",
      cpu: "1",
      memory: "4Gi",
      sidecars: [CONFIG_RELOADER],
      ...(opts.unschedulable ? { fault: "Unschedulable" as const } : {}),
    },
    // Prometheus Operator labels what it runs for an Alertmanager with its name.
    { name: "alertmanager-main", kind: "StatefulSet", image: "quay.io/prometheus/alertmanager:v0.28.1", replicas: 1, port: 9093, storage: "5Gi", component: "alert-router", sidecars: [CONFIG_RELOADER], labels: { alertmanager: "main" } },
    { name: "kube-state-metrics", kind: "Deployment", image: "registry.k8s.io/kube-state-metrics/kube-state-metrics:v2.16.0", replicas: 1, port: 8080, component: "exporter", cpu: "100m", memory: "256Mi" },
    { name: "node-exporter", kind: "DaemonSet", image: "quay.io/prometheus/node-exporter:v1.9.1", port: 9100, component: "exporter", cpu: "50m", memory: "64Mi" },
    { name: "grafana-operator", kind: "Deployment", image: "ghcr.io/grafana/grafana-operator:v5.19.4", replicas: 1, port: 8081, component: "controller", cpu: "100m", memory: "256Mi" },
    { name: "grafana-deployment", kind: "Deployment", image: "grafana/grafana:12.1.1", replicas: 1, port: 3000, component: "grafana" },
  ],
})

const storefront = (scale: number, opts: { otel?: boolean; tag?: string; host?: string; pendingWeb?: boolean; canary?: string }): NamespaceSeed => ({
  name: "storefront",
  team: "team-storefront",
  workloads: [
    {
      name: "storefront-web",
      kind: "Deployment",
      image: img("storefront-web", opts.tag ?? "2.14.1"),
      replicas: 2 * scale,
      port: 8080,
      host: opts.host,
      component: "frontend",
      ...(opts.pendingWeb ? { fault: "Unschedulable" as const } : {}),
    },
    {
      name: "storefront-api",
      kind: "Deployment",
      image: img("storefront-api", opts.tag ?? "2.14.1"),
      replicas: 1 + scale,
      port: 8080,
      component: "api",
      cpu: "500m",
      memory: "512Mi",
      ...(opts.canary ? { track: "stable" } : {}),
      ...(opts.otel ? { annotations: OTEL_NODEJS } : {}),
    },
    // The next release on one replica, behind the same Service.
    ...(opts.canary
      ? [{ name: "storefront-api-canary", app: "storefront-api", track: "canary", kind: "Deployment" as const, image: img("storefront-api", opts.canary), replicas: 1, port: 8080, component: "api", cpu: "500m", memory: "512Mi" }]
      : []),
    { name: "storefront-cache", kind: "StatefulSet", image: "redis:7.4.5-alpine", replicas: scale > 1 ? 3 : 1, port: 6379, storage: "10Gi", component: "cache" },
  ],
})

/** The mesh proxy payments runs beside each service: mTLS to the payment providers. */
const ENVOY = { name: "envoy", image: "envoyproxy/envoy:v1.35.1" }
/** prometheus-operator adds one to everything it runs, to reload config on change. */
const CONFIG_RELOADER = { name: "config-reloader", image: "quay.io/prometheus-operator/prometheus-config-reloader:v0.85.0" }

const payments = (scale: number, opts: { otel?: boolean; host?: string; crashWorker?: boolean; badImage?: boolean; tag?: string; secrets?: ("payments-api" | "payments-worker")[] }): NamespaceSeed => ({
  name: "payments",
  team: "team-payments",
  workloads: [
    {
      name: "payments-api",
      kind: "Deployment",
      image: img("payments-api", opts.badImage ? "3.9.0-rc.1" : (opts.tag ?? "3.8.2")),
      replicas: 1 + scale,
      port: 8080,
      component: "api",
      host: opts.host,
      cpu: "500m",
      memory: "512Mi",
      sidecars: [ENVOY],
      ...(opts.secrets?.includes("payments-api") ? { secretClass: "payments-api" } : {}),
      ...(opts.otel ? { annotations: OTEL_SIDECAR } : {}),
      ...(opts.badImage ? { fault: "ImagePullBackOff" as const } : {}),
    },
    {
      name: "payments-worker",
      kind: "Deployment",
      image: img("payments-worker", opts.tag ?? "3.8.2"),
      replicas: scale,
      component: "worker",
      sidecars: [ENVOY],
      ...(opts.secrets?.includes("payments-worker") ? { secretClass: "payments-worker" } : {}),
      ...(opts.crashWorker ? { fault: "CrashLoopBackOff" as const, faultCount: scale } : {}),
    },
  ],
})

const search = (scale: number, opts: { pendingVolume?: boolean }): NamespaceSeed => ({
  name: "search",
  team: "team-search",
  workloads: [
    { name: "search-api", kind: "Deployment", image: img("search-api", "1.22.0"), replicas: scale + 1, port: 8080, component: "api" },
    {
      name: "elasticsearch",
      kind: "StatefulSet",
      image: "docker.elastic.co/elasticsearch/elasticsearch:9.1.3",
      replicas: 3,
      port: 9200,
      storage: scale > 1 ? "250Gi" : "50Gi",
      component: "search",
      cpu: "1",
      memory: "4Gi",
      ...(opts.pendingVolume ? { fault: "UnboundPVC" as const } : {}),
    },
  ],
})

/** OpenShift's own: a few of the namespaces its operators work in (see `openshift.ts`). */
const openshift: NamespaceSeed[] = (
  [
    ["openshift-cluster-version", [["cluster-version-operator", 1]]],
    ["openshift-machine-api", [["machine-api-operator", 1], ["machine-api-controllers", 1]]],
    ["openshift-machine-config-operator", [["machine-config-operator", 1], ["machine-config-controller", 1], ["machine-config-daemon", 0]]],
    ["openshift-ingress-operator", [["ingress-operator", 1]]],
    ["openshift-ingress", [["router-default", 2, 443]]],
    ["openshift-dns", [["dns-default", 0]]],
    ["openshift-authentication", [["oauth-openshift", 2, 6443]]],
    ["openshift-console", [["console", 2, 8443]]],
    ["openshift-insights", [["insights-operator", 1]]],
    ["openshift-operator-lifecycle-manager", [["olm-operator", 1], ["catalog-operator", 1], ["package-server-manager", 1], ["packageserver", 2, 5443]]],
    ["openshift-marketplace", [["marketplace-operator", 1]]],
    ["openshift-operators", []],
    ["openshift-logging", []],
    ["openshift-nfd", []],
    ["openshift-compliance", []],
    ["openshift-lightspeed", []],
    ["openshift-monitoring", [["prometheus-k8s", 2, 9091], ["thanos-querier", 2, 9091], ["kube-state-metrics", 1, 8443]]],
  ] as [string, [string, number, number?][]][]
).map(([name, workloads]) => ({
  name,
  workloads: workloads.map(([w, replicas, port]) => ({
    name: w,
    // None: one on each node.
    kind: w === "prometheus-k8s" ? "StatefulSet" : replicas ? "Deployment" : "DaemonSet",
    image: `quay.io/openshift-release-dev/ocp-v4.0-art-dev:${w}`,
    ...(replicas ? { replicas } : {}),
    ...(port ? { port } : {}),
    cpu: "20m",
    memory: "100Mi",
  })),
}))

// ---------------------------------------------------------------- clusters

export const FLEET: ClusterSeed[] = [
  {
    name: "mgmt-eu-west",
    spec: { displayName: "Management (EU West)", provider: "gke", region: "europe-west1", environment: "management", server: "https://34.76.12.9" },
    version: "v1.33.4-gke.1245000",
    ageDays: 412,
    pools: [{ name: "system", count: 3, instanceType: "e2-standard-4", cpu: 4, memoryGi: 16 }],
    namespaces: [
      kubeSystem(), fluxSystem,
      {
        name: "argocd",
        team: "platform",
        workloads: [
          { name: "argocd-server", kind: "Deployment", image: "quay.io/argoproj/argocd:v3.1.5", replicas: 2, port: 8080, component: "server", host: "argocd.acme.io" },
          { name: "argocd-repo-server", kind: "Deployment", image: "quay.io/argoproj/argocd:v3.1.5", replicas: 2, port: 8081, component: "repo-server" },
          { name: "argocd-application-controller", kind: "StatefulSet", image: "quay.io/argoproj/argocd:v3.1.5", replicas: 1, port: 8082, component: "application-controller", cpu: "1", memory: "2Gi" },
          { name: "argocd-redis", kind: "Deployment", image: "redis:7.2.7-alpine", replicas: 1, port: 6379, component: "redis" },
        ],
      },
      {
        name: "kubernetic-system",
        team: "platform",
        workloads: [{ name: "kubernetic", kind: "Deployment", image: "ghcr.io/kubernetichq/kubernetic:v5.1.0", replicas: 2, port: 8080, host: "idp.acme.io", component: "server" }],
      },
      certManager,
      externalSecrets,
      kyverno(1),
      crossplaneSystem,
      infra("platform"), infra("storefront"), infra("payments"), infra("search"),
      ingressNginx,
      envoyGateway,
      monitoring(1, "50Gi"),
      ...clusterApi,
    ],
  },
  {
    name: "prod-eu-west-1",
    spec: { displayName: "Production (EU West)", provider: "gke", region: "europe-west1", environment: "production", server: "https://35.205.88.41" },
    version: "v1.33.4-gke.1245000",
    ageDays: 388,
    pools: [
      { name: "default-pool", count: 4, instanceType: "n2-standard-8", cpu: 8, memoryGi: 32 },
      { name: "highmem-pool", count: 2, instanceType: "n2-highmem-8", cpu: 8, memoryGi: 64 },
    ],
    namespaces: [kubeSystem(), fluxSystem, cnpgSystem, pgoSystem, storefront(3, { otel: true, host: "shop.acme.io", canary: "2.15.0-rc.2" }), payments(3, { otel: true, host: "pay.acme.io" }), search(2, {}), monitoring(2), ingressNginx, envoyGateway, certManager, externalSecrets, kyverno(3), istioSystem, keda(), velero, argoRollouts(2), ...opentelemetry, ...strimzi, trivy],
  },
  {
    name: "prod-us-east-1",
    spec: { displayName: "Production (US East)", provider: "eks", region: "us-east-1", environment: "production", server: "https://A1B2C3D4E5.gr7.us-east-1.eks.amazonaws.com" },
    version: "v1.32.7-eks-7c2c2e1",
    ageDays: 301,
    pools: [{ name: "general", count: 5, instanceType: "m6i.2xlarge", cpu: 8, memoryGi: 32 }],
    namespaces: [
      kubeSystem("602401143452.dkr.ecr.us-east-1.amazonaws.com/eks/kube-proxy:v1.32.7-eksbuild.2", [karpenter]), fluxSystem, cnpgSystem,
      storefront(3, { host: "us.shop.acme.io", pendingWeb: true }),
      payments(2, { host: "us.pay.acme.io", secrets: ["payments-api", "payments-worker"] }),
      // One Prometheus replica asks for more than any node has left.
      monitoring(2, "200Gi", { unschedulable: true }),
      ingressNginx,
      certManager,
      externalSecrets,
      kyverno(3),
      ...calico,
      keda(),
      velero,
    ],
  },
  {
    name: "staging-eu-west-1",
    spec: { displayName: "Staging (EU West)", provider: "gke", region: "europe-west1", environment: "staging", server: "https://34.140.7.201" },
    version: "v1.34.1-gke.1070000",
    ageDays: 190,
    pools: [{ name: "default-pool", count: 3, instanceType: "e2-standard-8", cpu: 8, memoryGi: 32 }],
    namespaces: [
      kubeSystem("registry.k8s.io/kube-proxy:v1.34.1", [...cilium(2), sealedSecrets]), fluxSystem, cnpgSystem, pgoSystem,
      storefront(1, { otel: true, host: "staging.shop.acme.io", tag: "2.15.0-rc.2" }),
      payments(1, { otel: true, crashWorker: true, tag: "3.9.0-rc.1", secrets: ["payments-api"] }),
      search(1, { pendingVolume: true }),
      monitoring(1, "50Gi"),
      ingressNginx,
      traefik,
      certManager,
      externalSecrets,
      kyverno(1),
      keda(true),
      velero,
      gatekeeper(1),
      argoRollouts(1),
      argoWorkflows,
      tekton,
      ...opentelemetry,
      ...knative,
      trivy,
    ],
  },
  {
    name: "dev-kind",
    spec: { displayName: "Dev (kind, local)", provider: "kind", region: "local", environment: "development", server: "https://127.0.0.1:6443" },
    version: "v1.34.0",
    ageDays: 12,
    pools: [{ name: "control-plane", count: 1, instanceType: "kind", cpu: 12, memoryGi: 24 }],
    namespaces: [kubeSystem("registry.k8s.io/kube-proxy:v1.34.0", [...cilium(1), sealedSecrets]), fluxSystem, cnpgSystem, payments(1, { badImage: true }), tekton],
  },
  {
    name: "edge-ap-south-1",
    spec: { displayName: "Edge (Mumbai)", provider: "k3s", region: "ap-south-1", environment: "production", server: "https://edge-mum-01.acme.io:6443" },
    version: "v1.33.3+k3s1",
    ageDays: 64,
    pools: [{ name: "edge", count: 2, instanceType: "c6g.xlarge", cpu: 4, memoryGi: 8 }],
    namespaces: [kubeSystem("registry.k8s.io/kube-proxy:v1.33.3", [sealedSecrets]), fluxSystem, storefront(1, { host: "in.shop.acme.io" }), traefik, certManager, gatekeeper(1), metallb, monitoring(1, "20Gi"), longhorn],
  },
  {
    name: "ocp-eu-central-1",
    spec: { displayName: "OpenShift (Frankfurt)", provider: "openshift", region: "eu-central-1", environment: "production", server: "https://api.ocp-eu-central-1.acme.io:6443" },
    version: "v1.33.5",
    ageDays: 143,
    pools: [
      { name: "master", count: 3, instanceType: "m6i.xlarge", cpu: 4, memoryGi: 16 },
      { name: "worker", count: 3, instanceType: "m6i.2xlarge", cpu: 8, memoryGi: 32 },
    ],
    namespaces: [...openshift, storefront(1, { canary: "2.15.0-rc.2" })],
  },
]

export const shortName = (cluster: string) =>
  ({
    "mgmt-eu-west": "mgmt",
    "prod-eu-west-1": "prod-eu",
    "prod-us-east-1": "prod-us",
    "staging-eu-west-1": "staging",
    "dev-kind": "dev",
    "edge-ap-south-1": "edge",
    "ocp-eu-central-1": "ocp-eu",
  })[cluster] ?? cluster
