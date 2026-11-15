import type { Meta, StoryObj } from "@storybook/react-vite"
import { ResourceTable } from "./ResourceTable"

const meta = {
  title: "Organisms/ResourceTable",
  component: ResourceTable,
  args: { query: { cluster: "*", group: "apps", version: "v1", resource: "deployments" }, actions: "all" },
} satisfies Meta<typeof ResourceTable>
export default meta
type Story = StoryObj<typeof meta>

/** Columns are the type's own, as `kubectl get deployments` prints it, with Cluster and Namespace; CPU and Memory are the `deployments` View's `extraColumns`, as its actions are. */
export const DeploymentsAcrossFleet: Story = {}
/** `kubectl get nodes`: Status, Roles, Age and Version, and `-o wide`'s addresses, OS, kernel and runtime in the columns menu. */
export const Nodes: Story = { args: { query: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "nodes" } } }
/** The view's Capacity, with how full the volume is, takes the place of the type's own. */
export const PersistentVolumeClaims: Story = { args: { query: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "persistentvolumeclaims" } } }
/** Rows open in a details panel the table owns; ↑/↓ or Tab then browse through it. Its left edge drags to resize, and the open tab follows the browsing. */
export const WithDetailsPanel: Story = { args: { details: true } }
/** `kubectl get pods -n payments`: no Namespace column, and IP, Node, Nominated Node and Readiness Gates (`-o wide`) in the columns menu. */
export const PodsInOneNamespace: Story = { args: { query: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "pods", namespace: "payments" } } }
/** A CRD with a View (Argo CD). */
export const ArgoApplications: Story = { args: { query: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications" } } }
/** A CRD without a View falls back to its printer columns. */
/** One cluster that doesn't serve the type: not an error, as a fan-out skips it too. */
export const NotInstalled: Story = { args: { query: { cluster: "dev-kind", group: "argoproj.io", version: "v1alpha1", resource: "applications" } } }
export const CrdWithoutView: Story = { args: { query: { cluster: "*", group: "grafana.integreatly.org", version: "v1beta1", resource: "grafanafolders" } } }
/** Optional columns (`priority`) start off, as `kubectl get` leaves them to `-o wide`: "Default branch" and "Created" are turned on from the columns menu, which the browser remembers and "Reset to default" undoes. */
export const OptionalColumns: Story = { args: { query: { cluster: "mgmt-eu-west", group: "github.portal.kubernetic.com", version: "v1alpha1", resource: "repositories" } } }
/** Every column is in the filters menu, however many values it has or few (the box on top of its list finds one). Any number of values can be ticked; what is ticked shows beside the search box, a chip per column, each value with an × to take it off. Archived starts on `false` (its `filterDefault`). */
export const ColumnFilters: Story = { args: { query: { cluster: "mgmt-eu-west", group: "github.portal.kubernetic.com", version: "v1alpha1", resource: "repositories" } } }
/** Labels and Annotations close the filters menu, with no column to show: by key, each opening "Exists", "Does not exist" and the values the rows hold for it. The picks of one key widen (`app in (a, b)`), another key narrows, as a label selector reads. The columns menu's "Add a column" lists the same keys: ticking one adds a column of its values (`kubectl get -L`), which the browser remembers with the rest. */
export const LabelFilters: Story = { args: { query: { cluster: "prod-eu-west-1", group: "apps", version: "v1", resource: "deployments" } } }
export const WithWhereFilter: Story = { args: { query: { cluster: "*", group: "", version: "v1", resource: "pods" }, where: [{ path: "$status", op: "notin", value: ["Running"] }] } }
export const Empty: Story = { args: { query: { cluster: "dev-kind", group: "apps", version: "v1", resource: "statefulsets", namespace: "default" } } }
export const Loading: Story = { parameters: { fakeBackend: { latency: Infinity } } }
export const UnreachableCluster: Story = { args: { query: { cluster: "edge-ap-south-1", group: "", version: "v1", resource: "pods" } }, parameters: { fakeBackend: { unreachable: ["edge-ap-south-1"] } } }
/** Sam can list deployments only in the payments namespace; the rest are filtered server-side. */
export const AsDeveloper: Story = { parameters: { persona: "sam" } }
export const Forbidden: Story = { args: { query: { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "secrets" } }, parameters: { persona: "sam" } }
