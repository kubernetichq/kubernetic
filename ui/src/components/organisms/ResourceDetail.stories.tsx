import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, waitFor, within } from "storybook/test"
import { ResourceDetail } from "./ResourceDetail"
import { TerminalDock } from "./TerminalDock"

const meta = { title: "Organisms/ResourceDetail", component: ResourceDetail } satisfies Meta<typeof ResourceDetail>
export default meta
type Story = StoryObj<typeof meta>

/** A Secret's YAML tab: its values, decoded, all in one text; "Manifest" is the whole object. */
export const SecretYaml: Story = {
  args: { objRef: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "secrets", namespace: "payments", name: "payments-db-app" } },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("tab", { name: "YAML" }))
    await waitFor(() => expect(canvasElement.querySelector(".cm-content")?.textContent).toContain('port: "5432"'))
  },
}

/** Shells opened in (or moved to) the panel show under the story, as under every screen. */
const withTerminalDock: NonNullable<Story["decorators"]> = [
  (Story) => (
    <div className="flex min-h-[calc(100svh-2rem)] flex-col">
      <div className="flex-1">
        <Story />
      </div>
      <TerminalDock />
    </div>
  ),
]

export const StatefulSetWithPendingVolume: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "apps", version: "v1", resource: "statefulsets", namespace: "search", name: "elasticsearch" } } }
export const PodWithLogs: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "pods", namespace: "payments", name: "payments-db-1" } } }
/** Its Logs tab merges its pods' lines by time, each tagged with its pod. */
export const DeploymentLogs: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" } } }
export const DaemonSetLogs: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "daemonsets", namespace: "monitoring", name: "node-exporter" } } }
/** The Service selects the stable Deployment and its canary: Logs shows one workload at a time. */
export const ServiceWithCanaryLogs: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "services", namespace: "storefront", name: "storefront-api" } } }
export const ArgoApplication: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "storefront-prod-us" } } }
export const ArgoApplicationDegraded: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "payments-staging" } } }
export const ArgoApplicationUnreachable: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "storefront-edge" } }, parameters: { fakeBackend: { unreachable: ["edge-ap-south-1"] } } }
/** The applications it generates, by their owner. */
export const ArgoApplicationSet: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applicationsets", namespace: "argocd", name: "search" } } }
/** Where its applications may deploy, and its sync window. */
export const ArgoProject: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "appprojects", namespace: "argocd", name: "payments" } } }
/** A Flux Kustomization's View adds a Resources tab: its inventory with live status. */
export const FluxKustomization: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "kustomize.toolkit.fluxcd.io", version: "v1", resource: "kustomizations", namespace: "flux-system", name: "flux-system" } } }
/** A failed build: Flux keeps the last applied inventory, so the tree still shows it. */
export const FluxKustomizationBuildFailed: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "kustomize.toolkit.fluxcd.io", version: "v1", resource: "kustomizations", namespace: "flux-system", name: "infrastructure" } } }
/** An upgrade out of retries: its History shows the release still deployed beneath the failed one, and "Reset failures and retry" is offered. */
export const FluxHelmReleaseFailed: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "helm.toolkit.fluxcd.io", version: "v2", resource: "helmreleases", namespace: "flux-system", name: "metrics-server" } } }
export const FluxAlert: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "notification.toolkit.fluxcd.io", version: "v1", resource: "alerts", namespace: "flux-system", name: "platform" } } }
/** A CloudNativePG cluster: its View adds Instances, Roles, Backups and Databases tabs. */
export const PostgresCluster: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "postgresql.cnpg.io", version: "v1", resource: "clusters", namespace: "payments", name: "payments-db" } } }
/** WAL archiving is failing: backups can't reach the bucket. */
export const PostgresClusterArchivingFailing: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "postgresql.cnpg.io", version: "v1", resource: "clusters", namespace: "payments", name: "payments-db" } } }
/** A replica can't be scheduled; the cluster waits for it. */
export const PostgresClusterReplicaPending: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "postgresql.cnpg.io", version: "v1", resource: "clusters", namespace: "payments", name: "payments-db" } } }
/** A Database whose owner role doesn't exist. */
export const PostgresDatabaseNotApplied: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "postgresql.cnpg.io", version: "v1", resource: "databases", namespace: "storefront", name: "storefront-db-catalog" } } }
/** A backup Velero refused to run, and why: its storage location can't be reached. */
export const VeleroBackupRefused: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "velero.io", version: "v1", resource: "backups", namespace: "velero", name: "storefront-archive" } } }
/** Where backups are kept: those in it, and the repositories of their volumes' data, a table that is left out where there are none (`hideWhenEmpty`). */
export const VeleroStorageLocation: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "velero.io", version: "v1", resource: "backupstoragelocations", namespace: "velero", name: "default" } } }
/** Paused, which Velero itself still calls Enabled, so it has no next backup; those it took beneath. */
export const VeleroSchedulePaused: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "velero.io", version: "v1", resource: "schedules", namespace: "velero", name: "search-weekly" } } }
/** Renewal keeps failing (Let's Encrypt can't look up CAA); the current certificate still serves. The Requests tab has both. */
export const Certificate: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "cert-manager.io", version: "v1", resource: "certificates", namespace: "storefront", name: "storefront-web-tls" } } }
/** The failed request; its Order tab shows the invalid ACME order. */
export const CertificateRequestFailed: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "cert-manager.io", version: "v1", resource: "certificaterequests", namespace: "storefront", name: "storefront-web-tls-2" } } }
/** A renewal stuck on its HTTP-01 challenge: request → Order tab → order → Challenges tab. */
export const CertificateRequestPending: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "cert-manager.io", version: "v1", resource: "certificaterequests", namespace: "storefront", name: "storefront-web-tls-2" } } }
/** A CA Issuer whose secret was never issued, and the certificates waiting on it. */
export const IssuerNotReady: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "cert-manager.io", version: "v1", resource: "issuers", namespace: "payments", name: "payments-ca" } } }
export const ClusterIssuer: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "cert-manager.io", version: "v1", resource: "clusterissuers", name: "letsencrypt-prod" } } }
/** Syncing through a Vault store that can't log in; the Keys tab shows what it reads, Events why it fails. */
export const ExternalSecretStoreNotReady: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "external-secrets.io", version: "v1", resource: "externalsecrets", namespace: "payments", name: "payments-api-stripe" } } }
/** One key doesn't exist in AWS Secrets Manager; the Secret still has the other two. */
export const ExternalSecretMissingKey: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "external-secrets.io", version: "v1", resource: "externalsecrets", namespace: "storefront", name: "storefront-api" } } }
/** Vault refuses the store's Kubernetes login; its ExternalSecrets tab lists everything that went stale. */
export const SecretStoreNotReady: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "external-secrets.io", version: "v1", resource: "secretstores", namespace: "payments", name: "payments-vault" } } }
export const ClusterSecretStore: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "external-secrets.io", version: "v1", resource: "clustersecretstores", name: "platform-secrets" } } }
export const ClusterExternalSecret: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "external-secrets.io", version: "v1", resource: "clusterexternalsecrets", name: "ghcr-pull" } } }
export const PushSecret: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "external-secrets.io", version: "v1alpha1", resource: "pushsecrets", namespace: "payments", name: "payments-db-warehouse" } } }
/** In Audit: Grafana and the storefront's Redis still come from Docker Hub. */
export const ClusterPolicyAudit: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "kyverno.io", version: "v1", resource: "clusterpolicies", name: "restrict-image-registries" } } }
/** Enforced on production; its Blocked requests list the `:latest` debug build turned away. */
export const ClusterPolicyBlocked: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "kyverno.io", version: "v1", resource: "clusterpolicies", name: "disallow-latest-tag" } } }
/** On namespaces: the `default` namespace predates it and has no owner. */
export const ClusterPolicyNamespaces: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "kyverno.io", version: "v1", resource: "clusterpolicies", name: "require-namespace-owner" } } }
/** The payments team's signature check: staging's release candidates were signed by the release branch, not main. */
export const KyvernoPolicySignatures: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "kyverno.io", version: "v1", resource: "policies", namespace: "payments", name: "verify-image-signatures" } } }
/** One replica can't be scheduled while a node is NotReady; Targets and Rules list what it selects. */
export const PrometheusDegraded: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "monitoring.coreos.com", version: "v1", resource: "prometheuses", namespace: "monitoring", name: "k8s" } } }
export const Alertmanager: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "monitoring.coreos.com", version: "v1", resource: "alertmanagers", namespace: "monitoring", name: "main" } } }
/** Copied from the chart's README with `release: kube-prometheus-stack`: no Prometheus selects it. */
export const ServiceMonitorNotSelected: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "monitoring.coreos.com", version: "v1", resource: "servicemonitors", namespace: "search", name: "elasticsearch" } } }
/** A `[5min]` range in the 3.9 branch's new alert: Prometheus loads none of the group. */
export const PrometheusRuleRejected: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "monitoring.coreos.com", version: "v1", resource: "prometheusrules", namespace: "payments", name: "payments-slo" } } }
/** Its Slack webhook Secret was never created. */
export const AlertmanagerConfigRejected: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "monitoring.coreos.com", version: "v1alpha1", resource: "alertmanagerconfigs", namespace: "search", name: "search" } } }
export const AlertmanagerConfigPlatform: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "monitoring.coreos.com", version: "v1alpha1", resource: "alertmanagerconfigs", namespace: "monitoring", name: "platform" } } }
export const Grafana: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "grafana.integreatly.org", version: "v1beta1", resource: "grafanas", namespace: "monitoring", name: "grafana" } } }
/** Without allowCrossNamespaceImport no Grafana instance takes it; the action sets it. */
export const GrafanaDashboardNoInstance: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "grafana.integreatly.org", version: "v1beta1", resource: "grafanadashboards", namespace: "storefront", name: "storefront-checkout" } } }
/** Same title as the dashboard it replaces, in the same folder. */
export const GrafanaDashboardNameExists: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "grafana.integreatly.org", version: "v1beta1", resource: "grafanadashboards", namespace: "search", name: "search-latency" } } }
/** Grafana-managed alerts, one of them on the ledger database. */
export const GrafanaAlertRuleGroup: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "grafana.integreatly.org", version: "v1beta1", resource: "grafanaalertrulegroups", namespace: "payments", name: "payments-business" } } }
/** Most of its CPU limit is used, and Metrics shows how much of its nodes the pods request. */
/** A Trivy report: its image's vulnerabilities, those a newer version of the package fixes apart from those none does. */
export const TrivyVulnerabilityReport: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "aquasecurity.github.io", version: "v1alpha1", resource: "vulnerabilityreports", namespace: "search", name: "statefulset-elasticsearch-elasticsearch" } } }
/** A benchmark Trivy checks a cluster against: the controls it fails, then all of them. */
export const TrivyComplianceReport: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "aquasecurity.github.io", version: "v1alpha1", resource: "clustercompliancereports", name: "k8s-nsa-1.0" } } }
/** What breaks it, each a link; its View is that of every kind of its group. */
export const GatekeeperConstraint: Story = { args: { objRef: { cluster: "edge-ap-south-1", group: "constraints.gatekeeper.sh", version: "v1beta1", resource: "k8sallowedrepos", name: "approved-registries" } } }
export const StrimziKafka: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "kafka.strimzi.io", version: "v1", resource: "kafkas", namespace: "streaming", name: "events" } } }
export const StrimziTopic: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "kafka.strimzi.io", version: "v1", resource: "kafkatopics", namespace: "streaming", name: "orders" } } }
export const StrimziConnectorTaskFailed: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "kafka.strimzi.io", version: "v1", resource: "kafkaconnectors", namespace: "streaming", name: "orders-to-warehouse" } } }
export const LonghornBackupTargetDown: Story = { args: { objRef: { cluster: "edge-ap-south-1", group: "longhorn.io", version: "v1beta2", resource: "backuptargets", namespace: "longhorn-system", name: "head-office" } } }
/** One of its sets of workers finds no host for a machine: the status says so where its phase stays Provisioned. */
export const ClusterAPICluster: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "cluster.x-k8s.io", version: "v1beta2", resource: "clusters", namespace: "workload-clusters", name: "analytics" } } }
export const LonghornClaim: Story = { args: { objRef: { cluster: "edge-ap-south-1", group: "", version: "v1", resource: "persistentvolumeclaims", namespace: "storefront", name: "data-storefront-cache-0" } } }
/** How full it is, the Services with an address from it, and beneath it what announces it. */
export const MetalLBAddressPool: Story = { args: { objRef: { cluster: "edge-ap-south-1", group: "metallb.io", version: "v1beta1", resource: "ipaddresspools", namespace: "metallb-system", name: "shop-floor" } } }
export const MetalLBPeerDown: Story = { args: { objRef: { cluster: "edge-ap-south-1", group: "metallb.io", version: "v1beta2", resource: "bgppeers", namespace: "metallb-system", name: "switch-b" } } }
export const KnativeServiceSplit: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "serving.knative.dev", version: "v1", resource: "services", namespace: "shop-events", name: "thumbnails" } } }
export const KnativeServiceFailed: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "serving.knative.dev", version: "v1", resource: "services", namespace: "shop-events", name: "newsletter" } } }
export const KnativeRevisionAtZero: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "serving.knative.dev", version: "v1", resource: "revisions", namespace: "shop-events", name: "receipts-00002" } } }
export const KnativeBroker: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "eventing.knative.dev", version: "v1", resource: "brokers", namespace: "shop-events", name: "default" } } }
export const KnativeTrigger: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "eventing.knative.dev", version: "v1", resource: "triggers", namespace: "shop-events", name: "send-receipt" } } }
/** An upgrade that waits for approval, a version its OperatorGroup doesn't suit, what a plan would install, and a catalog whose pod can't start. */
export const OlmSubscription: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "operators.coreos.com", version: "v1alpha1", resource: "subscriptions", namespace: "openshift-logging", name: "cluster-logging" } } }
export const OlmSubscriptionTopology: Story = { args: { ...OlmSubscription.args, tab: "topology" } }
export const OlmSubscriptionUnresolved: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "operators.coreos.com", version: "v1alpha1", resource: "subscriptions", namespace: "openshift-lightspeed", name: "lightspeed-operator" } } }
export const OlmOperatorFailed: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "operators.coreos.com", version: "v1alpha1", resource: "clusterserviceversions", namespace: "openshift-nfd", name: "nfd.v4.20.0" } } }
export const OlmCatalogDown: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "operators.coreos.com", version: "v1alpha1", resource: "catalogsources", namespace: "openshift-marketplace", name: "acme-operators" } } }
/** OpenShift in the middle of an update: the version, an operator that is degraded, and the workers, restarted one at a time. */
export const OpenShiftClusterVersion: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "config.openshift.io", version: "v1", resource: "clusterversions", name: "version" } } }
export const OpenShiftOperatorDegraded: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "config.openshift.io", version: "v1", resource: "clusteroperators", name: "insights" } } }
export const OpenShiftMachineConfigPool: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "machineconfiguration.openshift.io", version: "v1", resource: "machineconfigpools", name: "worker" } } }
/** Its one machine asks for an instance the zone doesn't have. */
export const OpenShiftMachineSetFailing: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "machine.openshift.io", version: "v1beta1", resource: "machinesets", namespace: "openshift-machine-api", name: "ocp-eu-x7k2p-gpu-eu-central-1c" } } }
/** One sends a tenth of its traffic to a canary, the other asks for a hostname that is taken. */
export const OpenShiftRouteSplit: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "route.openshift.io", version: "v1", resource: "routes", namespace: "storefront", name: "storefront-api" } } }
export const OpenShiftRouteRefused: Story = { args: { objRef: { cluster: "ocp-eu-central-1", group: "route.openshift.io", version: "v1", resource: "routes", namespace: "storefront", name: "storefront-relaunch" } } }
export const GatekeeperTemplateInError: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "templates.gatekeeper.sh", version: "v1", resource: "constrainttemplates", name: "k8simagedigests" } } }
/** Part way: its steps say which is done and which holds it, and the summary both versions. */
export const ArgoRolloutPaused: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "argoproj.io", version: "v1alpha1", resource: "rollouts", namespace: "storefront", name: "recommendations" } } }
/** An analysis turned it back. */
export const ArgoRolloutAborted: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "argoproj.io", version: "v1alpha1", resource: "rollouts", namespace: "storefront", name: "recommendations" } } }
export const ArgoRolloutBlueGreen: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "argoproj.io", version: "v1alpha1", resource: "rollouts", namespace: "payments", name: "fraud-check" } } }
export const ArgoExperiment: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "argoproj.io", version: "v1alpha1", resource: "experiments", namespace: "storefront", name: "recommendations-ranking" } } }
/** Its traces go to a Tempo that isn't there: Metrics shows what was lost, Logs why. */
export const OpenTelemetryCollector: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "opentelemetry.io", version: "v1beta1", resource: "opentelemetrycollectors", namespace: "observability", name: "node-agent" } } }
/** Applied by the operator, and yet it never starts: its logs say why. */
export const OpenTelemetryCollectorBroken: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "opentelemetry.io", version: "v1beta1", resource: "opentelemetrycollectors", namespace: "observability", name: "logs-to-kafka" } } }
/** It runs in the pods that ask for it. */
export const OpenTelemetryCollectorSidecar: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "opentelemetry.io", version: "v1beta1", resource: "opentelemetrycollectors", namespace: "payments", name: "sidecar" } } }
export const OpenTelemetryInstrumentation: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "opentelemetry.io", version: "v1alpha1", resource: "instrumentations", namespace: "storefront", name: "default" } } }
export const SealedSecret: Story = { args: { objRef: { cluster: "edge-ap-south-1", group: "bitnami.com", version: "v1alpha1", resource: "sealedsecrets", namespace: "storefront", name: "razorpay" } } }
export const SealedSecretNotUnsealed: Story = { args: { objRef: { cluster: "edge-ap-south-1", group: "bitnami.com", version: "v1alpha1", resource: "sealedsecrets", namespace: "storefront", name: "cdn-purge-token" } } }
export const KarpenterNodePool: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "karpenter.sh", version: "v1", resource: "nodepools", name: "general" } } }
/** Its class finds no image, so it launches nothing. */
export const KarpenterNodePoolNotReady: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "karpenter.sh", version: "v1", resource: "nodepools", name: "gpu" } } }
export const KarpenterEC2NodeClass: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "karpenter.k8s.aws", version: "v1", resource: "ec2nodeclasses", name: "default" } } }
/** What it fetches, the pods that mount it, and the Secret it also keeps. */
export const SecretProviderClass: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "secrets-store.csi.x-k8s.io", version: "v1", resource: "secretproviderclasses", namespace: "payments", name: "payments-api" } } }
/** Its triggers, the HPA KEDA writes, and in Metrics the replicas beside what each trigger read. */
export const KedaScaledObject: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "keda.sh", version: "v1alpha1", resource: "scaledobjects", namespace: "payments", name: "payments-worker" } } }
/** Its Prometheus refuses the token, so it runs its fallback's replicas. */
export const KedaScaledObjectFallback: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "keda.sh", version: "v1alpha1", resource: "scaledobjects", namespace: "search", name: "search-api" } } }
/** Paused at six replicas: no HPA, and Resume in place of Pause. */
export const KedaScaledObjectPaused: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "keda.sh", version: "v1alpha1", resource: "scaledobjects", namespace: "storefront", name: "storefront-web" } } }
export const KedaScaledJob: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "keda.sh", version: "v1alpha1", resource: "scaledjobs", namespace: "payments", name: "invoice-render" } } }
/** Which key of which Secret fills each parameter, never its value. */
export const KedaTriggerAuthentication: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "keda.sh", version: "v1alpha1", resource: "triggerauthentications", namespace: "payments", name: "payments-rabbitmq" } } }
export const KedaCloudEventSourceFailed: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "eventing.keda.sh", version: "v1alpha1", resource: "cloudeventsources", namespace: "payments", name: "payments-scaling" } } }
/** Scaled to zero until someone opens it. */
export const KedaHttpScaledObject: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "http.keda.sh", version: "v1alpha1", resource: "httpscaledobjects", namespace: "storefront", name: "storefront-preview" } } }
export const KedaInterceptorRoute: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "http.keda.sh", version: "v1beta1", resource: "interceptorroutes", namespace: "search", name: "search-docs" } } }
export const PolicyException: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "kyverno.io", version: "v2", resource: "policyexceptions", namespace: "kyverno", name: "node-exporter-host-namespaces" } } }
/** EKS won't resize the node group while a node is NotReady: the XR exists and is Ready, but its composition's status-transformer step reports the failed update (ComposedResourceError). */
export const CompositeClusterNodeGroupFailing: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "platform.acme.io", version: "v1alpha1", resource: "kubernetesclusters", namespace: "infra-platform", name: "prod-us-east-1" } } }
/** Still being created: the node pool waits for the cluster's ID. */
export const CompositeClusterCreating: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "platform.acme.io", version: "v1alpha1", resource: "kubernetesclusters", namespace: "infra-platform", name: "sandbox-eu-west-1" } } }
/** Another AWS account owns the name, so the bucket and its three settings all fail. */
export const CompositeBucketNameTaken: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "platform.acme.io", version: "v1alpha1", resource: "buckets", namespace: "infra-storefront", name: "storefront-media-us" } } }
export const CompositeBucket: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "platform.acme.io", version: "v1alpha1", resource: "buckets", namespace: "infra-payments", name: "payments-statements" } } }
/** An XRD: its composite resources across namespaces, and the Compositions that build them. */
export const CompositeResourceDefinition: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "apiextensions.crossplane.io", version: "v2", resource: "compositeresourcedefinitions", name: "buckets.platform.acme.io" } } }
export const Composition: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "apiextensions.crossplane.io", version: "v1", resource: "compositions", name: "kubernetescluster-eks" } } }
export const CrossplaneProvider: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "pkg.crossplane.io", version: "v1", resource: "providers", name: "upbound-provider-aws-s3" } } }
export const ClusterCR: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "portal.kubernetic.com", version: "v1alpha1", resource: "clusters", name: "prod-us-east-1" } } }
export const FormCR: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "portal.kubernetic.com", version: "v1alpha1", resource: "forms", name: "web-service" } } }
export const ViewCR: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "portal.kubernetic.com", version: "v1alpha1", resource: "views", name: "argocd-applications" } } }
export const NotFound: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "nope" } } }
export const ReadOnlyForDeveloper: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" } }, parameters: { persona: "sam" } }
export const Loading: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" } }, parameters: { fakeBackend: { latency: Infinity } } }
/**
 * Terminal opens a shell in the first running pod's default container, in the panel below;
 * its menu picks another pod or container. Try `ls`, `env`, `cat /etc/resolv.conf`.
 */
export const DeploymentTerminal: Story = { decorators: withTerminalDock, args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" } } }
/** Each pod runs the app and an envoy sidecar: the menu opens a submenu of containers per pod, the app marked default. */
export const MultiContainerTerminal: Story = { decorators: withTerminalDock, args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" } } }
/** One pod, two containers: the menu lists them directly. */
export const PodMultiContainerTerminal: Story = { decorators: withTerminalDock, args: { objRef: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "pods", namespace: "payments", name: "payments-api-s975pndcd4-5c5gk" } } }
/** The worker crash-loops but its envoy sidecar runs: the button attaches to envoy, the menu says why the worker can't be. */
export const CrashingAppWithSidecarTerminal: Story = { decorators: withTerminalDock, args: { objRef: { cluster: "staging-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-worker" } } }
/** One container: a plain button, nothing to pick. */
export const PodTerminal: Story = { decorators: withTerminalDock, args: { objRef: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "pods", namespace: "payments", name: "payments-db-1" } } }
/** The Service's menu has a section per workload: the stable Deployment and its canary. */
export const ServiceTerminal: Story = { decorators: withTerminalDock, args: { objRef: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "services", namespace: "storefront", name: "storefront-api" } } }
/** A distroless controller: exec starts, finds no shell and exits 126, as it does on a real cluster. */
export const TerminalWithoutShell: Story = { decorators: withTerminalDock, args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "flux-system", name: "source-controller" } } }
/** On-call reads pods but may not `create pods/exec`: Terminal is disabled and says why. */
export const TerminalNotAllowed: Story = { parameters: { persona: "jordan" }, args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" } } }
/** A workflow's Topology: its template above it, and its steps in the order they run, in place of its pods. */
export const ArgoWorkflowTopology: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "argoproj.io", version: "v1alpha1", resource: "workflows", namespace: "storefront", name: "release-lkn42" }, tab: "topology" } }
/** A schedule in a time zone of its own, and the workflows it started. */
export const ArgoCronWorkflow: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "argoproj.io", version: "v1alpha1", resource: "cronworkflows", namespace: "payments", name: "nightly-ledger" } } }
/** The last run of each is a pipeline's to say: its tasks in order, and its runs. */
export const TektonPipeline: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "tekton.dev", version: "v1", resource: "pipelines", namespace: "payments", name: "payments-build" } } }
