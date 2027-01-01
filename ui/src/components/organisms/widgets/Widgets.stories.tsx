import type { Meta, StoryObj } from "@storybook/react-vite"
import type { Widget } from "@/api/idp"
import { PageCanvas } from "./PageCanvas"

/** Each widget type, configured inline exactly as it would be in a Page CR. */
const meta = { title: "Organisms/Widgets", component: PageCanvas, decorators: [(S) => <div className="bg-muted/30 p-4"><S /></div>] } satisfies Meta<typeof PageCanvas>
export default meta
type Story = StoryObj<typeof meta>

const nodes = { cluster: "*", group: "", version: "v1", resource: "nodes" }
const w = (widget: Widget) => ({ args: { widgets: [widget] } })

export const Stat: Story = w({ id: "s", type: "stat", title: "Nodes ready", icon: "server", colSpan: 4, showTotal: true, query: nodes, where: [{ path: "$status", op: "eq", value: "Ready" }] })
export const StatTrend: Story = w({ id: "s", type: "stat", title: "Nodes ready", icon: "server", colSpan: 4, showTotal: true, query: { ...nodes, cluster: "*" }, where: [{ path: "$status", op: "eq", value: "Ready" }], trend: { style: "bars", query: 'sum(kube_node_status_condition{condition="Ready",status="true"})' } })
export const StatTrendArea: Story = w({ id: "s", type: "stat", title: "Nodes ready", icon: "server", colSpan: 4, showTotal: true, query: { ...nodes, cluster: "*" }, where: [{ path: "$status", op: "eq", value: "Ready" }], trend: { query: 'sum(kube_node_status_condition{condition="Ready",status="true"})' } })
/** Nothing to count: Prometheus has no series to sum, and the trend is a flat 0 like the number. */
export const StatTrendEmpty: Story = w({ id: "s", type: "stat", title: "Pods healthy", icon: "box", colSpan: 4, showTotal: true, query: { cluster: "*", namespace: "default", group: "", version: "v1", resource: "pods" }, where: [{ path: "$status", op: "in", value: ["Running", "Completed"] }], trend: { query: 'sum(kube_pod_status_phase{phase=~"Running|Succeeded",namespace="default"})' } })
export const StatCritical: Story = w({ id: "s", type: "stat", title: "Pods failing", icon: "triangle-alert", colSpan: 4, intentWhenNonZero: "critical", query: { cluster: "*", group: "", version: "v1", resource: "pods" }, where: [{ path: "$status", op: "notin", value: ["Running", "Completed"] }] })
export const Table: Story = w({ id: "t", type: "table", title: "Certificates", colSpan: 12, query: { cluster: "*", group: "cert-manager.io", version: "v1", resource: "certificates" }, columns: [{ header: "Name", path: "metadata.name", format: "link", link: "$detail" }, { header: "Cluster", path: "$cluster", format: "cluster" }, { header: "Ready", path: "status.conditions[type=Ready].status", format: "status" }, { header: "Expires", path: "status.notAfter", format: "age" }] })
/** Clicking a row (not its name link) slides the object's detail page in from the right. */
/** A list linked item by item (`$value`), next to a single link and an empty list. */
export const DetailLinks: Story = {
  args: {
    context: {
      object: {
        apiVersion: "platform.example.com/v1alpha1",
        kind: "App",
        metadata: { name: "shop", namespace: "shop" },
        status: { hostnames: ["shop.example.com", "api.shop.example.com", "admin.shop.example.com"], docs: "docs.shop.example.com", aliases: [] },
      },
    },
    widgets: [
      {
        id: "d",
        type: "detail",
        title: "App",
        colSpan: 6,
        source: "{{object}}",
        fields: [
          { header: "Hostnames", path: "status.hostnames", format: "link", link: "https://{{$value}}" },
          { header: "Docs", path: "status.docs", format: "link", link: "https://{{$value}}" },
          { header: "Aliases", path: "status.aliases", format: "link", link: "https://{{$value}}" },
        ],
      },
    ],
  },
}

/** `rows`: a list inside the object (here a Postgres cluster's managed roles), one row per item. */
export const DetailRows: Story = {
  args: {
    context: {
      object: {
        apiVersion: "postgresql.cnpg.io/v1",
        kind: "Cluster",
        metadata: { name: "payments-db", namespace: "payments" },
        spec: {
          managed: {
            roles: [
              { name: "ledger", ensure: "present", login: true, connectionLimit: 50, passwordSecret: { name: "payments-db-ledger" }, comment: "Ledger service" },
              { name: "analytics_ro", ensure: "present", login: true, inRoles: ["pg_read_all_data"], connectionLimit: 10, passwordSecret: { name: "payments-db-analytics-ro" } },
              { name: "legacy_reports", ensure: "absent" },
            ],
          },
        },
      },
    },
    widgets: [
      {
        id: "roles",
        type: "detail",
        title: "Managed roles",
        colSpan: 12,
        source: "{{object}}",
        rows: "spec.managed.roles",
        fields: [
          { header: "Role", path: "name", format: "mono" },
          { header: "Ensure", path: "ensure", format: "status", intents: { present: "good", absent: "neutral" } },
          { header: "Login", template: "{{login ?? false}}", format: "status" },
          { header: "Member of", path: "inRoles" },
          { header: "Connection limit", template: "{{connectionLimit ?? -1}}", align: "right" },
          { header: "Password secret", path: "passwordSecret.name", format: "mono" },
        ],
      },
    ],
  },
}
export const TableRowDetails: Story = w({ id: "t", type: "table", title: "Deployments", colSpan: 12, rowClick: "details", actions: ["scale", "restart"], query: { cluster: "*", group: "apps", version: "v1", resource: "deployments" }, columns: [{ header: "Name", path: "metadata.name", format: "link", link: "$detail" }, { header: "Cluster", path: "$cluster", format: "cluster" }, { header: "Namespace", path: "metadata.namespace" }, { header: "Status", path: "$status", format: "status" }] })
export const ChartBars: Story = w({ id: "c", type: "chart", title: "Nodes per cluster", colSpan: 6, chart: "bar", groupBy: "$cluster", query: nodes })
export const ChartStacked: Story = w({ id: "c", type: "chart", title: "Argo CD health", colSpan: 6, chart: "stacked", groupBy: "status.health.status", query: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications" } })
export const Cards: Story = w({ id: "k", type: "cards", title: "Forms", colSpan: 12, query: { cluster: "mgmt-eu-west", group: "portal.kubernetic.com", version: "v1alpha1", resource: "forms" }, card: { title: "spec.title", subtitle: "spec.description", icon: "spec.icon", status: "spec.category", link: "/create/{{metadata.name}}" } })
/** With a search box, a heading per category, and what most people come for first. */
export const CardsGrouped: Story = w({ id: "k", type: "cards", colSpan: 12, search: true, groupBy: "spec.category", order: [{ path: "spec.category", first: ["Applications", "Platform"] }, { path: "spec.category" }, { path: "metadata.name", first: ["web-service"] }, { path: "spec.title" }], query: { cluster: "mgmt-eu-west", group: "portal.kubernetic.com", version: "v1alpha1", resource: "forms" }, card: { title: "spec.title", subtitle: "spec.description", icon: "spec.icon", link: "/create/{{metadata.name}}" } })
const controllerPods = { cluster: "prod-us-east-1", namespace: "flux-system", group: "", version: "v1", resource: "pods", labelSelector: "app=helm-controller" }
/** The lines of a controller's JSON logs about one object. */
export const Logs: Story = w({ id: "l", type: "logs", title: "Controller logs", colSpan: 12, query: controllerPods, lines: [{ path: "name", op: "eq", value: "metrics-server" }] })
export const LogsNoneMatching: Story = w({ id: "l", type: "logs", title: "Controller logs", colSpan: 12, query: controllerPods, lines: [{ path: "name", op: "eq", value: "nothing" }] })
export const Markdown: Story = w({ id: "m", type: "markdown", colSpan: 12, content: "### Hello {{user.displayName}}\nBindings work in text too." })
/** PromQL over the top bar's time range: CPU by namespace on one cluster, as the Studio's template starts it. */
export const Timeseries: Story = {
  ...w({
    id: "ts",
    type: "timeseries",
    title: "CPU by namespace",
    description: "Cores used by each namespace's containers",
    colSpan: 12,
    cluster: "{{scope.cluster}}",
    unit: "cpu",
    series: [{ query: 'sum by (namespace) (rate(container_cpu_usage_seconds_total{container!="",container!="POD"}[{{range.rate}}]))', legend: "{{metric.namespace}}" }],
  }),
  parameters: { scope: { cluster: "prod-eu-west-1" } },
}
export const Form: Story = w({ id: "f", type: "form", colSpan: 6, form: "persistent-volume" })
/** The top bar's scope drives a table; selecting a row drives a detail pane. */
export const Bindings: Story = {
  parameters: { scope: { namespace: "payments" } },
  args: {
    widgets: [
      { id: "svc", type: "table", title: "Services", colSpan: 8, rowClick: "select", pageSize: 6, query: { cluster: "{{scope.cluster}}", namespace: "{{scope.namespace ?? ''}}", group: "", version: "v1", resource: "services" }, columns: [{ header: "Name", path: "metadata.name" }, { header: "Cluster", path: "$cluster", format: "cluster" }, { header: "Type", path: "spec.type" }] },
      { id: "detail", type: "detail", title: "Service", colSpan: 4, source: "{{widgets.svc.selectedRow}}", emptyText: "Select a service.", fields: [{ header: "Name", path: "metadata.name", format: "link", link: "$detail" }, { header: "Cluster IP", path: "spec.clusterIP", format: "mono" }, { header: "Selector", path: "spec.selector", format: "labels" }] },
      { id: "pods", type: "table", title: "Pods behind it", colSpan: 12, query: { cluster: "{{widgets.svc.selectedRow.$cluster}}", namespace: "{{widgets.svc.selectedRow.metadata.namespace}}", labelSelector: "{{widgets.svc.selectedRow.spec.selector}}", group: "", version: "v1", resource: "pods" }, columns: [{ header: "Pod", path: "metadata.name" }, { header: "Status", path: "$status", format: "status" }] },
    ],
  },
}

/**
 * Clickable stats and charts publish filters; the table lists them in
 * `filterBy`. Filters combine, show as chips on the table, and clear on a
 * second click or from the chip.
 */
export const StatsAndChartFilterTable: Story = {
  args: {
    widgets: [
      { id: "degraded", type: "stat", title: "Degraded", icon: "heart-crack", colSpan: 4, selectable: true, intentWhenNonZero: "critical", query: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications" }, where: [{ path: "status.health.status", op: "eq", value: "Degraded" }] },
      { id: "out-of-sync", type: "stat", title: "Out of sync", icon: "git-compare", colSpan: 4, selectable: true, intentWhenNonZero: "warning", query: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications" }, where: [{ path: "status.sync.status", op: "eq", value: "OutOfSync" }] },
      { id: "total", type: "stat", title: "Applications (no filter, not clickable)", icon: "git-branch", colSpan: 4, selectable: true, query: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications" } },
      { id: "health", type: "chart", title: "Health", colSpan: 12, chart: "stacked", selectable: true, groupBy: "status.health.status", query: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications" } },
      {
        id: "apps",
        type: "table",
        title: "Applications",
        colSpan: 12,
        pageSize: 8,
        filterBy: ["degraded", "out-of-sync", "health"],
        query: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications" },
        columns: [{ header: "Application", path: "metadata.name" }, { header: "Sync", path: "status.sync.status", format: "status" }, { header: "Health", path: "status.health.status", format: "status" }],
      },
    ],
  },
}

const argoTree = {
  resources: "status.resources",
  cluster: "spec.destination.name",
  rootBadges: [{ header: "Health", path: "status.health.status", format: "status" as const }, { header: "Sync", path: "status.sync.status", format: "status" as const }],
  badges: [{ header: "Health", path: "health.status", format: "status" as const }, { header: "Sync", path: "status", format: "status" as const }],
}

/**
 * A tree bound to a table's selected row: the application's resources in its
 * destination cluster, found through `ownerReferences` as the user. Clicking a
 * node opens it in the details panel.
 */
export const TreeFromSelectedRow: Story = {
  args: {
    widgets: [
      { id: "apps", type: "table", title: "Applications", colSpan: 12, rowClick: "select", pageSize: 5, search: true, query: { cluster: "mgmt-eu-west", namespace: "argocd", group: "argoproj.io", version: "v1alpha1", resource: "applications" }, columns: [{ header: "Application", path: "metadata.name" }, { header: "Sync", path: "status.sync.status", format: "status" }, { header: "Health", path: "status.health.status", format: "status" }] },
      { id: "tree", type: "tree", title: "Resources", colSpan: 12, source: "{{widgets.apps.selectedRow}}", ...argoTree },
    ],
  },
}
