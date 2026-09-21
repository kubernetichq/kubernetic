import type { Meta, StoryObj } from "@storybook/react-vite"
import { ResourceDetail } from "./ResourceDetail"

const meta = { title: "Organisms/ResourceDetail", component: ResourceDetail } satisfies Meta<typeof ResourceDetail>
export default meta
type Story = StoryObj<typeof meta>

export const StatefulSetWithPendingVolume: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "apps", version: "v1", resource: "statefulsets", namespace: "search", name: "elasticsearch" } } }
export const PodWithLogs: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "pods", namespace: "payments", name: "payments-db-1" } } }
export const ArgoApplication: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "storefront-prod-us" } } }
/** Its ResourceView adds a Resources tab: the tree of what it deployed into its destination. */
export const ArgoApplicationDegraded: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "payments-staging" } } }
/** The destination is unreachable: the tree shows the application alone and says so. */
export const ArgoApplicationUnreachable: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "storefront-edge" } } }
/** A Flux Kustomization's ResourceView adds a Resources tab: its inventory with live status. */
export const FluxKustomization: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "kustomize.toolkit.fluxcd.io", version: "v1", resource: "kustomizations", namespace: "flux-system", name: "flux-system" } } }
/** A failed build: Flux keeps the last applied inventory, so the tree still shows it. */
export const FluxKustomizationBuildFailed: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "kustomize.toolkit.fluxcd.io", version: "v1", resource: "kustomizations", namespace: "flux-system", name: "infrastructure" } } }
/** A CloudNativePG cluster: its ResourceView adds Instances, Roles, Backups and Databases tabs. */
export const PostgresCluster: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "postgresql.cnpg.io", version: "v1", resource: "clusters", namespace: "payments", name: "payments-db" } } }
/** WAL archiving is failing: backups can't reach the bucket. */
export const PostgresClusterArchivingFailing: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "postgresql.cnpg.io", version: "v1", resource: "clusters", namespace: "payments", name: "payments-db" } } }
/** A replica can't be scheduled; the cluster waits for it. */
export const PostgresClusterReplicaPending: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "postgresql.cnpg.io", version: "v1", resource: "clusters", namespace: "payments", name: "payments-db" } } }
/** A Database whose owner role doesn't exist. */
export const PostgresDatabaseNotApplied: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "postgresql.cnpg.io", version: "v1", resource: "databases", namespace: "storefront", name: "storefront-db-catalog" } } }
/** Renewal keeps failing (Let's Encrypt can't look up CAA); the current certificate still serves. The Requests tab has both. */
export const Certificate: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "cert-manager.io", version: "v1", resource: "certificates", namespace: "storefront", name: "storefront-web-tls" } } }
/** The failed request; its Order tab shows the invalid ACME order. */
export const CertificateRequestFailed: Story = { args: { objRef: { cluster: "prod-us-east-1", group: "cert-manager.io", version: "v1", resource: "certificaterequests", namespace: "storefront", name: "storefront-web-tls-2" } } }
/** A renewal stuck on its HTTP-01 challenge: request → Order tab → order → Challenges tab. */
export const CertificateRequestPending: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "cert-manager.io", version: "v1", resource: "certificaterequests", namespace: "storefront", name: "storefront-web-tls-2" } } }
/** A CA Issuer whose secret was never issued, and the certificates waiting on it. */
export const IssuerNotReady: Story = { args: { objRef: { cluster: "staging-eu-west-1", group: "cert-manager.io", version: "v1", resource: "issuers", namespace: "payments", name: "payments-ca" } } }
export const ClusterIssuer: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "cert-manager.io", version: "v1", resource: "clusterissuers", name: "letsencrypt-prod" } } }
export const ClusterCR: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "idp.kubernetic.io", version: "v1alpha1", resource: "clusters", name: "prod-us-east-1" } } }
export const ResourceFormCR: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "idp.kubernetic.io", version: "v1alpha1", resource: "resourceforms", name: "web-service" } } }
export const ResourceViewCR: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "idp.kubernetic.io", version: "v1alpha1", resource: "resourceviews", name: "argocd-applications" } } }
export const NotFound: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "nope" } } }
export const ReadOnlyForDeveloper: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" } }, parameters: { persona: "sam" } }
export const Loading: Story = { args: { objRef: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" } }, parameters: { fakeBackend: { latency: Infinity } } }
