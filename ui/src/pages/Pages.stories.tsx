import type { Meta, StoryObj } from "@storybook/react-vite"
import { CreatePage } from "./CreatePage"
import { ExploreGroupPage } from "./ExploreGroupPage"
import { ExplorePage } from "./ExplorePage"
import { NewClusterPage } from "./NewClusterPage"
import { PageObjectPage } from "./PageObjectPage"
import { PageTablePage } from "./PageTablePage"
import { PageViewPage } from "./PageViewPage"
import { ResourceDetailPage } from "./ResourceDetailPage"
import { ResourceListPage } from "./ResourceListPage"
import { WelcomePage } from "./WelcomePage"

/** Route-level pages, each mounted at a URL by the router decorator (no app shell). */
const meta = { title: "Pages", parameters: { layout: "padded" } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const PageView: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/argocd" } }
/** Workloads across the fleet, with what each Deployment, StatefulSet and pod uses now (metrics-server); select a Deployment to see its pods. */
export const PageViewWorkloads: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/workloads" } }
/** Nodes: per cluster, instance type and zone, each node's usage in its row, and each pod on the selected node's usage beside its requests. */
export const PageViewNodes: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/nodes" } }
/** Flux across the fleet: select a Kustomization to see what it applied. */
export const PageViewFlux: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/flux" } }
/** CloudNativePG across the fleet: select a Postgres cluster to see its instances and roles. */
export const PageViewPostgres: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/cnpg" } }
/** Velero across the fleet: its backups, schedules, restores and storage, and the server and node agents behind them. */
export const PageViewVelero: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/velero" } }
/** cert-manager across the fleet: select a certificate to see its requests; issuers, orders and challenges below. */
export const PageViewCertificates: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/certificates" } }
/** External Secrets across the fleet: select an ExternalSecret to see its keys and why it fails; stores, ClusterExternalSecrets and PushSecrets below. */
export const PageViewExternalSecrets: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/external-secrets" } }
/** What Karpenter launches on prod-us: a node that never joined, one that drifted, and a pool whose class finds no image. */
/** Trivy: the worst vulnerability reports first, the images with a secret in them, how workloads are set up, and the benchmarks. */
export const PageViewTrivy: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/trivy" } }
/** Constraints of every kind in one table, on the edge and on staging, and a template there that doesn't compile. */
export const PageViewGatekeeper: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/gatekeeper" } }
export const PageViewTekton: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/tekton" } }
/** Argo Workflows on staging: a release waiting for someone's word, one testing, one that failed, and the nightly ledger. */
export const PageViewArgoWorkflows: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/argo-workflows" } }
export const PageViewArgoRollouts: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/argo-rollouts" } }
/** Collectors on prod-eu and staging, where one names an exporter its image doesn't have and the agents' traces go nowhere. */
export const PageViewOpenTelemetry: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/opentelemetry" } }
/** Strimzi in production: a topic with too few brokers for it, a connector with a failed task, and a Kafka with no nodes. */
export const PageViewStrimzi: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/strimzi" } }
/** Longhorn on the edge: a volume with a replica nowhere to go, a backup that failed and a target that doesn't answer. */
export const PageViewLonghorn: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/longhorn" } }
/** Cluster API on the hub: two stores' clusters, one paused, and one missing a GPU machine. */
export const PageViewClusterAPI: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/cluster-api" } }
/** MetalLB on the edge: a full pool, a Service waiting for an address, and a switch that doesn't answer. */
export const PageViewMetalLB: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/metallb" } }
/** Knative on staging: a service trying a new revision, one scaled to zero, one whose last revision failed, and a trigger to a Service that isn't there. */
export const PageViewKnative: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/knative" } }
/** Operator Lifecycle Manager: an upgrade and a first install waiting for approval, a package no catalog has, an operator that can't watch one namespace, and a catalog that doesn't answer. */
export const PageViewOperators: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/olm" } }
/** An OpenShift cluster halfway through an update: its operators done but for one, its nodes restarting in turn, and a machine its cloud refused. */
export const PageViewOpenShift: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/openshift" } }
export const PageViewSealedSecrets: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/sealed-secrets" } }
export const PageViewKarpenter: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/karpenter" } }
/** Secrets mounted from AWS and Vault, and a pod on staging whose role Vault refuses. */
export const PageViewSecretsStore: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/secrets-store" } }
/** What KEDA scales: one falls back, one is paused, two on staging can't scale, and the HTTP add-on is there alone. */
export const PageViewKeda: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/keda" } }
/** A team sees its own namespace's: the cards of cluster-wide types (ClusterTriggerAuthentications, ClusterCloudEventSources) are left out. */
export const PageViewKedaAsPayments: Story = { render: () => <PageViewPage />, parameters: { persona: "sam", routePath: "/p/:page", route: "/p/keda" } }
/** Kyverno across the fleet: select a resource's report to see every rule's result and its violations; policies and exceptions below. */
export const PageViewKyverno: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/kyverno" } }
/** Monitoring across the fleet: what each Prometheus scrapes and loads, a rule group's rules, alert routing and Grafana; click a stat to filter. */
export const PageViewMonitoring: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/monitoring" } }
/** As the payments team: its rule group on staging doesn't parse. */
export const PageViewMonitoringAsPayments: Story = { render: () => <PageViewPage />, parameters: { persona: "sam", routePath: "/p/:page", route: "/p/monitoring" } }
/** Crossplane on the hub: pick an API, then a composite resource to see what it composed and what the cloud said; compositions, packages and credentials below. */
export const PageViewCrossplane: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/crossplane" } }
/** As a payments engineer: the platform's APIs to build with, and in each only the team's own composite resources (one bucket fails on a KMS key it can't use). */
export const PageViewCrossplaneAsPayments: Story = { render: () => <PageViewPage />, parameters: { persona: "sam", routePath: "/p/:page", route: "/p/crossplane" } }
/** A fleet without Argo CD: Home leaves out its Argo CD stat, whose `requires` no cluster serves. */
export const PageViewWithoutArgoCD: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/home", fakeBackend: { uninstalled: ["argoproj.io"] } } }
/** Storage's claims table full screen, between the Page and a claim drilled into from it. */
export const PageTable: Story = { render: () => <PageTablePage />, parameters: { routePath: "/p/:page/:widget", route: "/p/storage/claims" } }
/** A query of what nothing covers (`uncoveredBy`): the namespaces no running Velero schedule includes. Search's own schedule is paused; monitoring has none. */
export const PageTableUncovered: Story = { render: () => <PageTablePage />, parameters: { routePath: "/p/:page/:widget", route: "/p/velero/uncovered" } }
/** Overview's "Pods by status" opened from its Running bar: the pods it counts, filtered to Running (a chip, taken off as any filter). */
export const PageTableFromChartBar: Story = { render: () => <PageTablePage />, parameters: { routePath: "/p/:page/:widget", route: "/p/home/pods-by-status?group=Running" } }
/** Workloads' "Deployments available" opened: its trend, a slim card, over the deployments it counts, the table filling the rest. */
export const PageTableWithTrend: Story = { render: () => <PageTablePage />, parameters: { routePath: "/p/:page/:widget", route: "/p/workloads/deployments-available" } }
/** A claim drilled into from Storage's table: breadcrumbs back to the Page, ↑/↓ through the table's other claims. */
export const PageObject: Story = {
  render: () => <PageObjectPage />,
  parameters: { routePath: "/p/:page/:widget/:name", route: "/p/storage/claims/data-alertmanager-main-0?cluster=mgmt-eu-west&namespace=monitoring" },
}
/** The Argo CD page opened by URL on a fleet without Argo CD: it says why it's missing from the sidebar. */
export const PageViewNotInstalled: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/argocd", fakeBackend: { uninstalled: ["argoproj.io"] } } }
export const PageViewLoading: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/home", fakeBackend: { latency: Infinity } } }
export const PageViewMissing: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/does-not-exist" } }
export const ResourceList: Story = { render: () => <ResourceListPage />, parameters: { routePath: "/r/:group/:version/:resource", route: "/r/apps/v1/deployments?cluster=*" } }
/** Claims of a cluster: how much of each is used, from the kubelet's volume stats in Prometheus. */
export const ResourceListClaims: Story = { render: () => <ResourceListPage />, parameters: { routePath: "/r/:group/:version/:resource", route: "/r/core/v1/persistentvolumeclaims?cluster=staging-eu-west-1" } }
/** Volumes of a cluster, bound to their claims. */
export const ResourceListVolumes: Story = { render: () => <ResourceListPage />, parameters: { routePath: "/r/:group/:version/:resource", route: "/r/core/v1/persistentvolumes?cluster=staging-eu-west-1" } }
export const ResourceListNamespaced: Story = { render: () => <ResourceListPage />, parameters: { routePath: "/r/:group/:version/:resource", route: "/r/core/v1/pods?cluster=prod-eu-west-1&namespace=payments" } }
export const ResourceDetail: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: "/r/:cluster/:group/:version/:resource/:namespace/:name", route: "/r/staging-eu-west-1/apps/v1/statefulsets/search/elasticsearch" } }
/** A Deployment: its pods' usage now, and the last hour behind it. Restart it: the history keeps the pods the rollout replaced. */
export const ResourceDetailDeployment: Story = {
  render: () => <ResourceDetailPage />,
  parameters: { routePath: "/r/:cluster/:group/:version/:resource/:namespace/:name", route: "/r/prod-eu-west-1/apps/v1/deployments/storefront/storefront-web?tab=overview" },
}
const DETAIL = "/r/:cluster/:group/:version/:resource/:namespace/:name"
/**
 * Metrics tabs: `timeseries` widgets in each type's View, over the top
 * bar's time range, from the cluster's Prometheus. A Deployment's by pod, past
 * pods included.
 */
export const MetricsDeployment: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/prod-eu-west-1/apps/v1/deployments/storefront/storefront-web?tab=view:metrics" } }
/** What Trivy Operator reports of a Deployment (its current ReplicaSet's reports), where its cluster runs it. */
export const SecurityDeployment: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/staging-eu-west-1/apps/v1/deployments/payments/payments-worker?tab=view:security" } }
/** A pod that keeps crashing: its containers say which, how it last ended and where its logs are. */
export const CrashingPod: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/staging-eu-west-1/core/v1/pods/payments/payments-worker-mtm2hg2sdz-j7jqn" } }
/** A pod's, by container, against the pod's requests and limits. */
export const MetricsPod: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/prod-eu-west-1/core/v1/pods/storefront/storefront-web-cbhp24b998-88dhj?tab=view:metrics" } }
/** A Velero schedule's: how long since its last good backup, how they ended, took and weighed, what they held, and the snapshots they took. */
export const MetricsVeleroSchedule: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/prod-us-east-1/velero.io/v1/schedules/velero/nightly?tab=view:metrics" } }
/** A Velero schedule's own types beneath it (its view's `topology.children`): its newest five backups, the older stacked behind the fifth, each with the volumes it copied and what was restored from it. */
export const TopologyVeleroSchedule: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/prod-eu-west-1/velero.io/v1/schedules/velero/payments?tab=topology" } }
/** A Postgres cluster's: what names it, and of its backups those a schedule took beneath that. */
export const TopologyPostgres: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/staging-eu-west-1/postgresql.cnpg.io/v1/clusters/payments/payments-db?tab=topology" } }
/** What sends a Service traffic is beside what manages it: its Routes, one of them refused. */
export const TopologyServiceRoutes: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/ocp-eu-central-1/core/v1/services/storefront/storefront-web?tab=topology" } }
/** A certificate being renewed: each request, its ACME order, and the challenge that is stuck. */
export const TopologyCertificate: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/staging-eu-west-1/cert-manager.io/v1/certificates/storefront/storefront-web-tls?tab=topology" } }
/** An Argo CD application's: what it deployed into another cluster, read there, and whether each is in sync. */
export const TopologyArgoApplication: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/mgmt-eu-west/argoproj.io/v1alpha1/applications/argocd/payments-staging?tab=topology" } }
/** Its destination can't be reached: what it lists, as listed, and why there is no more. */
export const TopologyArgoApplicationUnreachable: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/mgmt-eu-west/argoproj.io/v1alpha1/applications/argocd/storefront-edge?tab=topology", fakeBackend: { unreachable: ["edge-ap-south-1"] } } }
/** What an application deployed: the application above it, in the cluster Argo CD runs in. */
export const TopologyDeployedByArgo: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/staging-eu-west-1/apps/v1/deployments/payments/payments-api?tab=topology" } }
/** An ApplicationSet's applications, each by itself: what they deployed is in other clusters. */
export const TopologyArgoApplicationSet: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/mgmt-eu-west/argoproj.io/v1alpha1/applicationsets/argocd/search?tab=topology" } }
/** A DaemonSet's: a pod a node. */
export const MetricsDaemonSet: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/prod-eu-west-1/apps/v1/daemonsets/kube-system/kube-proxy?tab=view:metrics" } }
/** A Service's: the pods behind its selector. */
export const MetricsService: Story = { render: () => <ResourceDetailPage />, parameters: { routePath: DETAIL, route: "/r/prod-eu-west-1/core/v1/services/storefront/storefront-web?tab=view:metrics" } }
/** A claim's volume, as the kubelet reports it: used against capacity, and inodes. */
export const MetricsPersistentVolumeClaim: Story = {
  render: () => <ResourceDetailPage />,
  parameters: { routePath: DETAIL, route: "/r/staging-eu-west-1/core/v1/persistentvolumeclaims/search/data-elasticsearch-0?tab=view:metrics" },
}
/** A volume's: those of the claim bound to it. */
export const MetricsPersistentVolume: Story = {
  render: () => <ResourceDetailPage />,
  parameters: { routePath: DETAIL, route: "/r/staging-eu-west-1/core/v1/persistentvolumes/_/pvc-34a08810-9958-4056-acd9-f33fb8eb0795?tab=view:metrics" },
}
/** A GitHub repository's pull requests over time, from the GitHub API server's own metrics: merged and closed in each stretch, and how many were open. */
export const ActivityRepository: Story = {
  render: () => <ResourceDetailPage />,
  parameters: { routePath: DETAIL, route: "/r/mgmt-eu-west/github.portal.kubernetic.com/v1alpha1/repositories/github/payments?tab=view:activity" },
}
export const ResourceDetailForbidden: Story = {
  render: () => <ResourceDetailPage />,
  parameters: { persona: "sam", routePath: "/r/:cluster/:group/:version/:resource/:namespace/:name", route: "/r/prod-eu-west-1/apps/v1/deployments/storefront/storefront-web" },
}
export const Create: Story = { render: () => <CreatePage />, parameters: { routePath: "/create/:form", route: "/create/namespace" } }
/** Self-service where no cluster runs CloudNativePG or Argo: their forms aren't offered. */
export const SelfServiceWithoutPostgres: Story = { render: () => <PageViewPage />, parameters: { routePath: "/p/:page", route: "/p/self-service", fakeBackend: { uninstalled: ["postgresql.cnpg.io", "argoproj.io"] } } }
/** A form reached by its URL though no cluster serves what it creates. */
export const CreateNotInstalled: Story = { render: () => <CreatePage />, parameters: { routePath: "/create/:form", route: "/create/postgres-cluster", fakeBackend: { uninstalled: ["postgresql.cnpg.io"] } } }
/** The Postgres cluster template: a CloudNativePG Cluster and, optionally, its daily backup schedule. */
export const CreatePostgresCluster: Story = { render: () => <CreatePage />, parameters: { routePath: "/create/:form", route: "/create/postgres-cluster" } }
export const Explore: Story = { render: () => <ExplorePage />, parameters: { routePath: "/explore/:cluster", route: "/explore/prod-eu-west-1" } }
/** One API group of a cluster: every type it serves, a table each, one below the other. */
export const ExploreGroup: Story = { render: () => <ExploreGroupPage />, parameters: { routePath: "/explore/:cluster/:group", route: "/explore/prod-eu-west-1/apps?namespace=payments" } }
/** Right after an install: the hub holds no Cluster, so everyone lands here to register the hub and find its Prometheus. */
export const Welcome: Story = { render: () => <WelcomePage />, parameters: { layout: "fullscreen", routePath: "/welcome", route: "/welcome", fakeBackend: { noClusters: true } } }
/** As a developer, whose AccessPolicies don't allow creating Clusters: the form says why it can't register. */
export const WelcomeAsDeveloper: Story = { render: () => <WelcomePage />, parameters: { layout: "fullscreen", persona: "sam", routePath: "/welcome", route: "/welcome", fakeBackend: { noClusters: true } } }
/** Every kubeconfig context not registered yet is offered, the hub first. */
export const NewCluster: Story = { render: () => <NewClusterPage />, parameters: { routePath: "/clusters/new", route: "/clusters/new", fakeBackend: { noClusters: true } } }
/** On the free allowance, before it is reached: the count says how many clusters the installation reaches. */
export const NewClusterFreeAllowance: Story = { render: () => <NewClusterPage />, parameters: { routePath: "/clusters/new", route: "/clusters/new", fakeBackend: { noClusters: true, clusterLimit: 2 } } }
/** Past the free allowance: the newest clusters registered aren't reached, and the page says so. */
export const NewClusterPastTheAllowance: Story = { render: () => <NewClusterPage />, parameters: { routePath: "/clusters/new", route: "/clusters/new", fakeBackend: { clusterLimit: 2 } } }
/** Every context is registered: a cluster reached by its server is added from YAML. */
export const NewClusterAllRegistered: Story = { render: () => <NewClusterPage />, parameters: { routePath: "/clusters/new", route: "/clusters/new" } }
