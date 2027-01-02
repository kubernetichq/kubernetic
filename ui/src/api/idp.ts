// The IDP describes itself with Kubernetes custom resources in the
// `portal.kubernetic.com` group, stored on the hub cluster:
//
//   Cluster        a connected cluster (the fleet)
//   Page           a screen: a grid of widgets bound to queries
//   View   how a resource type is listed and which actions it offers
//   Form   a creation form that renders one or more manifests
//   AccessPolicy   who may do what, on which clusters, and which pages they see
//   Profile        a sidebar layout (sections of pages) for the groups it names
//   Theme          the IDP's color scheme: a built-in preset and/or custom colors
//
// Everything the UI shows is driven by these objects; nothing is hard-coded
// per resource type.

import type { K8sObject, RouteRef, ServiceRef, Typed } from "./types"

export const IDP_GROUP = "portal.kubernetic.com"
export const IDP_VERSION = "v1alpha1"
/**
 * The cluster holding the IDP's own resources. The backend names it (see
 * `setHubCluster`); the fake backend's fleet calls it mgmt-eu-west.
 */
export let HUB_CLUSTER = "mgmt-eu-west"

/**
 * The cluster to start from where none is named. The hub, unless the portal
 * runs locally: there the hub's place is taken by a store on the user's
 * machine, which is no Kubernetes cluster, and this is the kubeconfig's
 * current context.
 */
export let DEFAULT_CLUSTER = HUB_CLUSTER
/**
 * Whether the portal runs locally (kubeconfig mode): every kubeconfig context
 * is a cluster, none is the hub, and the portal's own objects are files in
 * `LOCAL_STORE` on the user's machine. Else it runs in the hub cluster, which
 * holds them.
 */
export let LOCAL_MODE = false
/** The folder of the local store, in local mode. */
export let LOCAL_STORE = ""

/** Names the hub, and how the portal runs, before the app renders. */
export function setHubCluster(name: string, local?: { defaultCluster: string; store: string }) {
  HUB_CLUSTER = name
  DEFAULT_CLUSTER = local?.defaultCluster || name
  LOCAL_MODE = !!local
  LOCAL_STORE = local?.store ?? ""
}

/** A kind of object by its API group, "" for the core group. */
export interface GroupKind {
  group: string
  kind: string
}

/**
 * What a View's actions may create (an action's `create`), from the
 * portal's config (`actions.create`), never from a view: an action runs as
 * whoever clicks it and is written by whoever edits views. Local mode's
 * defaults until `/api/config` says otherwise (the fake's too).
 */
export let CREATE_KINDS: GroupKind[] = [
  { group: "batch", kind: "Job" },
  { group: "postgresql.cnpg.io", kind: "Backup" },
  { group: "velero.io", kind: "Backup" },
  { group: "velero.io", kind: "Restore" },
  { group: "velero.io", kind: "DeleteBackupRequest" },
  { group: "velero.io", kind: "DownloadRequest" },
  { group: "tekton.dev", kind: "PipelineRun" },
  { group: "tekton.dev", kind: "TaskRun" },
  { group: "argoproj.io", kind: "Workflow" },
  { group: "longhorn.io", kind: "Snapshot" },
  { group: "longhorn.io", kind: "Backup" },
]

/** The portal's version, from `/api/config`: what the user menu shows. Empty in the fake. */
export let APP_VERSION = ""

export function setAppVersion(version: string | undefined) {
  APP_VERSION = version ?? ""
}

/** Sets `CREATE_KINDS`, from `/api/config`. */
export function setCreateKinds(kinds: GroupKind[]) {
  CREATE_KINDS = kinds
}

/**
 * What no action may create, whatever the config says (which refuses them
 * too): an action that did would grant access, or read it, as whoever
 * clicked it. An entry without `kind` is every kind of its group.
 */
const FORBIDDEN_CREATE: { group: string; kind?: string }[] = [
  { group: "rbac.authorization.k8s.io" },
  { group: "", kind: "Secret" },
  { group: "", kind: "ServiceAccount" },
]

/** Nor may an action annotate one of these beside its own object (`before`). */
export const forbiddenCreate = (k: GroupKind) => FORBIDDEN_CREATE.some((f) => f.group === k.group && (!f.kind || f.kind === k.kind))
export const creatable = (k: GroupKind) => !forbiddenCreate(k) && CREATE_KINDS.some((c) => c.group === k.group && c.kind === k.kind)

/**
 * The cluster whose discovery stands for the fleet's where a list spans
 * clusters (`*`): the hub for the IDP's own types, else the default cluster.
 */
export function typesCluster(group?: string): string {
  return group === IDP_GROUP ? HUB_CLUSTER : DEFAULT_CLUSTER
}

/** Where the portal's own objects are saved, as a sentence says it: "on the hub", or "in the local store". */
export function onTheHub(): string {
  return LOCAL_MODE ? "in the local store" : "on the hub"
}

// ---------------------------------------------------------------- shared

export type Intent = "good" | "warning" | "critical" | "info" | "neutral"

export type ColumnFormat =
  | "text"
  | "mono"
  | "status"
  | "age"
  | "number"
  | "labels"
  /** A cluster by its environment, opening its Explore screen. */
  | "cluster"
  /** A namespace, opening its Namespace on the row's cluster. */
  | "namespace"
  | "link"
  /** A quantity in binary units (`16Gi` → `16 GiB`); hovering shows the exact value to copy. */
  | "bytes"
  /** A CPU quantity in cores (`7860m` → `7.86 cores`); hovering shows the exact value to copy. */
  | "cpu"
  /** How long it took: a `template` of its two times, `{{status.startTimestamp ?? ''}}/{{status.completionTimestamp ?? ''}}`. Nothing until both are there. */
  | "duration"
  /** A cron expression; hovering says it in words. */
  | "cron"
  /** When a cron expression next runs, in the column's `zone`, else UTC: nothing for an object that is suspended, paused or not valid. */
  | "nextRun"
  /** `2/3`, ready of wanted: up to ten boxes, filled for what is ready, else a bar; the figure on hover. Hovering a pod's names each container. Coloured by the row's `$status`, whose intents `intents` overrides. */
  | "ratio"
  /** A count and when it last went up, as `kubectl get` prints a pod's restarts: `14 (2m ago)`, which counts on. */
  | "countAge"
  /** A container image by its name and tag (`ghcr.io/acme/api:v2.4.1` → `api:v2.4.1`); hovering shows all of it to copy. */
  | "image"
  /** A source's revision by its branch or tag and a short commit (`main@sha1:3f2a91c…` → `main · 3f2a91c`); hovering shows all of it to copy. */
  | "revision"
  /** Yes or no, as a checkbox to read, ticked or empty. */
  | "boolean"

export interface Column {
  header: string
  /**
   * What the column shows, on hovering its header: where the value comes
   * from and how to read it. A `$usage` column without one says it for itself.
   */
  description?: string
  /**
   * Path into the object: `spec.replicas`, `status.conditions[type=Ready].status`, `$status`, `$cluster`, `data.$keys` (a map's keys, not its values); `[*]` reads a list (`spec.containers[*].image`) or a map's values (`status.diskStatus[*].storageMaximum`), summed by the `bytes`, `cpu` and `number` formats.
   * In a table, `$usage.cpu` and `$usage.memory` are what the row's running pods use now, from metrics-server (`kubectl top`): a Pod's own, a Service's or a workload's by their pod selector, else those `pods` picks; a Node's own (NodeMetrics). A Pod's shows as a share of its containers' requests, a workload's of its running pods' (by its template), a Node's of its allocatable.
   */
  path?: string
  /** Alternative to `path`: a string template, e.g. `{{status.readyReplicas ?? 0}}/{{spec.replicas}}`. */
  template?: string
  /**
   * Alternative to `path`, for what an object says by having one thing or
   * another (a SealedSecret's scope, by its annotations): the `value` of the
   * first case whose `when` all match, one with none always. A `value` may
   * be a template: `Set weight to {{setWeight}}%`.
   */
  cases?: { when?: Where[]; value: string }[]
  format?: ColumnFormat
  /**
   * For `link` format: a URL template, or `$detail` for the object's detail
   * page. `$value` is the value linked: `https://{{$value}}`. A list links
   * each item, comma separated, with `$value` the item.
   */
  link?: string
  /**
   * For `link` format, instead of `link`: the path of a reference to another
   * object (an Event's `involvedObject`, with `apiVersion`, `kind`, `name` and
   * maybe `namespace`; or `group` or `apiGroup` for `apiVersion`, as a NodePool's
   * `nodeClassRef` and a Cluster API Machine's `infrastructureRef` have), which the cell opens. Its type is looked up in the
   * row's cluster by kind; the row's namespace stands in for one left out.
   * Plain text while the cluster serves no such kind. A list of them (a list
   * field, or a `[*]` path: a Traefik route's `middlewares`) links each by
   * its name, comma separated. In a `detail` widget's `rows`, they're in the
   * cluster and namespace of the object the rows are of. Of several paths,
   * the first that holds one, as in a template: `spec.chartRef ?? spec.chart.spec.sourceRef`.
   * `.` is the row itself, where a `detail`'s `rows` are references (a constraint's violations).
   * What is there may be a name alone, or a list of them (an nginx canary's `stableIngress`): `refType` says of what.
   * With `status` format, the one object whose status it is (a Pipeline's last run), which the badge opens.
   */
  ref?: string
  /**
   * With `ref`: the type of references that name no `apiVersion` and `kind`,
   * as a Traefik route's middlewares don't: `{ group: traefik.io, kind: MiddlewareTCP }`.
   * `namespace`: the path of the one they're in, where it is written apart from them.
   */
  refType?: { group: string; kind: string; namespace?: string }
  /** With the `cron` and `nextRun` formats: the path of the time zone the schedule is in (`spec.timezone`). None there: UTC. */
  zone?: string
  /** Overrides the intent of `status`-formatted values; for a `ratio`, of the row's `$status`, which colours what isn't ready. */
  intents?: Record<string, Intent>
  align?: "left" | "right"
  /**
   * For a `$usage` column: a label selector, templated against the row, for
   * the pods an operator runs for it (`cnpg.io/cluster={{metadata.name}}`).
   * They are looked for in the row's namespace, or across its cluster for a
   * cluster-scoped row (a Crossplane Provider's, in crossplane-system).
   */
  pods?: string
  /**
   * What is used of the column's value (a capacity), from each row's
   * cluster's Prometheus, as the user: the cell shows the value over a meter
   * of how much is used, which it says on hover. Where the cluster has no
   * monitoring set up, or no series matches the row, the value alone.
   */
  used?: ColumnMetric
  /**
   * With the `cpu`, `bytes` and `number` formats: the path of what the value is
   * a share of, on the object itself (a NodePool's `status.resources.cpu` of its
   * `spec.limits.cpu`), or several that add up to it (an address pool's
   * assigned and available, a node's disks: `status.diskStatus[*].storageMaximum`). The value shows over a meter of that share, which
   * it says on hover; alone where the object sets none.
   */
  of?: string | string[]
  /**
   * In a summary, or a `detail` widget with no `rows`: left out where the object has no value, for what only some
   * of the type have (the Karpenter NodePool of a Node).
   */
  hideWhenEmpty?: boolean
  /**
   * In a table, as a CRD's printer column: above zero the column is optional,
   * left out until the viewer turns it on from the table's columns menu (what
   * `kubectl get` leaves to `-o wide`). Their browser remembers what they
   * changed, and the menu resets it. The first column always shows.
   */
  priority?: number
  /**
   * A table's filters menu offers every column, with nothing to
   * declare: its values to tick, any number of them, narrowing
   * the rows in the browser (ages, `$usage` and labels have none to tick).
   * This is the values ticked at first, as they read in the column's cells: `["false"]` on an `Archived` column starts a list on
   * what isn't archived. The viewer can take them off, and the filters menu
   * resets to them.
   */
  filterDefault?: string[]
}

/** An instant PromQL query joined to a table's rows by labels, one query a cluster. */
export interface ColumnMetric {
  /** Not templated: it covers every row, e.g. `sum by (namespace, persistentvolumeclaim) (kubelet_volume_stats_used_bytes)`. */
  query: string
  /** Each label that picks a row's series, and the path of the row it must equal: `{ namespace: metadata.namespace }`. */
  match: Record<string, string>
  /** Which of each cluster's Prometheuses, by the name of one of its `Cluster.spec.metrics`. Default: its default. */
  source?: string
}

export type WhereOp = "eq" | "neq" | "in" | "notin" | "exists" | "missing"

/**
 * One rule of an order: by the value at `path`, ascending unless
 * `descending`, or, with `first`, the objects holding those values before
 * the rest (`{ path: $status, first: [Running] }`). Those it finds alike go
 * by the next rule.
 */
export interface OrderBy {
  path: string
  /** These values lead, in this order; the rest are alike. */
  first?: string[]
  descending?: boolean
  /** Statuses that read so lead, in this order, whatever their word: `[critical]` puts what fails first, those of one word together. In place of `first`. */
  firstIntents?: Intent[]
}

export interface Where {
  /** A `[*]` in it reads a list (`spec.volumes[*].csi.driver`): any of its values may match, and `neq`, `notin` and `missing` want none to. */
  path: string
  op: WhereOp
  value?: string | string[]
  /** Skip this condition when its value renders empty — for filters bound to an optional selection. */
  optional?: boolean
}

/** A list query. `cluster` accepts a name, a glob (`prod-*`) or `*`; any field may be templated. */
export interface Query {
  cluster: string
  group: string
  version: string
  /** Its plural name. In a widget, `*` is every type of the group, listed as one: each a list and watch of its own, so for a group of few objects. */
  resource: string
  namespace?: string
  /** `app=web,tier!=cache`, or a single placeholder bound to a label map such as `spec.selector.matchLabels`. */
  labelSelector?: string
  /**
   * Only the objects of this name. In a select's options, not a widget's
   * query: for a type where several may share one, told apart by their labels
   * (OLM's PackageManifests, one per catalog).
   */
  named?: string
  where?: Where[]
  /** Only the objects no other object covers: the namespaces no backup schedule includes. */
  uncoveredBy?: Coverage
  /**
   * Only those of the clusters that serve this type too, for objects of
   * Kubernetes' own that say something about a tool only where it runs: the
   * LoadBalancer Services of the clusters with MetalLB. In a widget's query,
   * not a select's options.
   */
  servedWith?: TypeRequirement
  /**
   * Only those an object owns, by their `ownerReferences`: what a controller
   * writes about a workload (Trivy Operator's reports). In a widget's query,
   * not a select's options.
   */
  ownedBy?: Owned
}

/** The owner of a list's objects: see `Query.ownedBy`. */
export interface Owned {
  /** Its uid: `{{object.metadata.uid}}`. */
  uid: string
  /**
   * A type between the two, whose objects it owns and which own the listed
   * ones: a Deployment's ReplicaSets. Listed by its metadata and cells, in
   * the query's cluster and namespace, so its `where` reads only those: the
   * ReplicaSet of the Deployment's current revision, by its annotation.
   */
  through?: { group: string; version: string; resource: string; where?: Where[] }
}

/**
 * What covers the objects of a list, by their names: each object of this
 * type names those it covers in its own cluster, or globs of them. In a
 * widget's query, not a select's options. A cluster that doesn't serve the
 * type is left out: nothing there says what is covered.
 */
export interface Coverage {
  group: string
  version: string
  resource: string
  namespace?: string
  /** Which of them count: a schedule that isn't paused. */
  where?: Where[]
  /** Path of the names each covers; one that says none, or `*`, covers every one. */
  includes: string
  /** Path of the names it leaves out of those. */
  excludes?: string
  /** Names, or globs of them, that need no covering: `kube-*`. */
  ignore?: string[]
}

// ---------------------------------------------------------------- Page

/**
 * A resource type something depends on, usually one CRD of the tool it is
 * about (`applications` in `argoproj.io` for Argo CD). `group` is empty for
 * the core API.
 */
export interface TypeRequirement {
  group: string
  resource: string
}

export type WidgetType =
  | "stat"
  | "table"
  | "chart"
  | "cards"
  | "filter"
  | "markdown"
  | "form"
  | "detail"
  | "tree"
  | "capacity"
  | "timeseries"
  | "logs"

interface WidgetBase {
  id: string
  type: WidgetType
  title?: string
  description?: string
  /** Width on a 12-column grid. */
  colSpan: number
  /** Shown only while at least one cluster serves each of these types. */
  requires?: TypeRequirement[]
  /**
   * Left out of the page for a viewer who may not list what it queries: the
   * list is asked as them, and no cluster asked answers but with a 403.
   * Without it the widget says "No access". For what only some may see
   * (cluster-wide types on a page about a namespace's).
   */
  hideWhenForbidden?: boolean
}

export interface MeterThreshold {
  /** Percentage (0–100) the meter must reach for `intent` to apply. */
  atLeast: number
  intent: Intent
}

export interface StatWidget extends WidgetBase {
  type: "stat"
  query: Query
  /** Counted items; with `showTotal` the unfiltered count is shown as the denominator. */
  where?: Where[]
  showTotal?: boolean
  /**
   * Sums this quantity over the items instead of counting them, e.g. the
   * nodes' `status.capacity.cpu` (`[*]` expands a list); what isn't a
   * quantity counts as zero. `showTotal` sums over every item the same way.
   */
  sum?: string
  /** How `sum` reads: cpu (cores) or bytes. Default: a plain number. */
  unit?: "cpu" | "bytes"
  /**
   * Meter color under "x / y": one intent, or thresholds graded by the
   * percentage (the highest `atLeast` it reaches wins). Defaults to `good`.
   */
  meter?: Intent | MeterThreshold[]
  icon?: string
  /** Intent when the count is non-zero (e.g. `critical` for "failing pods"). */
  intentWhenNonZero?: Intent
  /** Clicking the stat publishes its `where` as a filter (see TableWidget.filterBy); clicking again clears it. */
  selectable?: boolean
  /** Its history from Prometheus, drawn behind the number over the top bar's time range. */
  trend?: StatTrend
  /**
   * What the number is. `count` (default): its objects, as above. `share`:
   * the share of the top bar's time range its `trend` held, each of its
   * series a share at each step (e.g. a database up, 0–1), every series'
   * every step alike (database-time): uptime, shown as a percent to its
   * nines (99.95%), their mean over time drawn behind it. Its title opens
   * that chart alone, full size (each series apart, by its `legend`); its
   * `query`'s cluster is whose Prometheus answers.
   */
  value?: "count" | "share"
}

/**
 * What a stat's number was over time, e.g. nodes ready:
 * `sum(kube_node_status_condition{condition="Ready",status="true"})`. Its
 * series are summed into one, from each cluster's Prometheus when the
 * cluster is `*`; clusters without monitoring are left out.
 */
export interface StatTrend {
  /** What it draws, where that isn't what the stat counts: `Backups completed a day`. Default: the stat's own title, over time. */
  title?: string
  /** PromQL, templated like a `timeseries` query (`range.rate`, `range.step`), values escaped for PromQL strings. */
  query: string
  /** Whose Prometheus answers, templated. Default: the stat's query's cluster (`*` for every cluster with monitoring). */
  cluster?: string
  /** Which of its Prometheuses, by the name of one of its `Cluster.spec.metrics`. Default: its default. */
  source?: string
  /** `bars` (one per step, a histogram) or `area`. Default `area`. */
  style?: "area" | "bars"
  /**
   * What each series is, templated with its labels as `metric` (and
   * `metric.$cluster`, the cluster that answered): `{{metric.cluster}}`.
   * The card sums them all; its chart over the table of what it counts
   * draws one each, e.g. each database's uptime.
   */
  legend?: string
  /** Of each series its `legend` names, in that chart (`ratio`: a share of the time, as a percent). Default: the stat's. */
  seriesUnit?: "cpu" | "bytes" | "bytesPerSecond" | "seconds" | "ratio" | "number"
}

/**
 * CPU or memory of the nodes in a cluster, on one bar: what they can
 * allocate, what running pods request and limit, and what metrics-server
 * measures now (where it runs).
 *
 * `namespace`, `labelSelector` and `where` pick which pods count, e.g. one
 * team's share of the nodes. Then "used" is those pods' own usage, and
 * nothing is shown as available: the other pods take their share too.
 */
export interface CapacityWidget extends WidgetBase {
  type: "capacity"
  resource: "cpu" | "memory"
  /** A cluster name, glob or `*`. Defaults to the top bar's, `{{scope.cluster}}`. */
  cluster?: string
  /** Only pods in this namespace; e.g. the top bar's `{{scope.namespace ?? ''}}`. */
  namespace?: string
  /** Only pods matching it: `team=payments`. */
  labelSelector?: string
  /** Only pods matching these conditions, on the Pod object: `metadata.labels["tier"]`, `spec.priorityClassName`. */
  where?: Where[]
  /**
   * One node instead of every node in the scope's cluster: templated, usually
   * a nodes table's `{{widgets.<id>.selectedRow}}`. Nothing selected: every node.
   */
  node?: string
}

/** One line (or one per label set) of a `timeseries` widget. */
export interface TimeseriesQuery {
  /**
   * A PromQL range query, templated. Besides the page's context (`object` on
   * a detail tab), it reads `range.rate` (a rate window for the step, `60s`),
   * `range.step` and `pods` (see `TimeseriesWidget.pods`). Every value
   * interpolated is escaped for a PromQL string literal.
   */
  query: string
  /**
   * The legend of each series it returns, templated with its labels as
   * `metric` (and `metric.$cluster`, the cluster that answered):
   * `{{metric.container}}`. Default: the labels, joined. Asking several
   * clusters, series of the same legend are summed.
   */
  legend?: string
  /**
   * Asked only where the page's context matches, its paths read off that
   * (`object.status.scaleTargetKind`): where what is charted has another
   * metric for each kind it may be, a query for each. A chart none of whose
   * queries match is left out of the page.
   */
  when?: Where[]
}

/** A value the series are judged by, on their axis: a request, a limit, a volume's capacity. */
export interface TimeseriesReference {
  label: string
  /** A path into the page's context; a `[*]` list is summed: `object.spec.containers[*].resources.requests.cpu`. Quantities are parsed. */
  path: string
}

/**
 * How values moved over the top bar's time range, from a cluster's Prometheus
 * (`Cluster.spec.metrics`), as the user. Showing one offers the time range in
 * the top bar.
 */
export interface TimeseriesWidget extends WidgetBase {
  type: "timeseries"
  /** The cluster whose Prometheus answers; templated: `{{object.$cluster}}`. */
  cluster: string
  /** Which of its Prometheuses: the name of one of its `Cluster.spec.metrics`. Default (and where a cluster names none of that name): its default. */
  source?: string
  /** cpu (cores), bytes, bytesPerSecond, seconds (a duration: a lag, a latency), ratio (0–1, shown as percent) or number. */
  unit: "cpu" | "bytes" | "bytesPerSecond" | "seconds" | "ratio" | "number"
  series: TimeseriesQuery[]
  references?: TimeseriesReference[]
  /**
   * Pods whose metrics the queries read, e.g. a Deployment's or a Service's
   * by their label selector. They become `{{pods}}`: an RE2 alternation for
   * `pod=~"{{pods}}"` matching each one's workload by the names its
   * controller gives pods, so the pods a rollout replaced count too.
   */
  pods?: Query
  /** Of the plot, in pixels. Default 180. */
  height?: number
  /** Left out of the page while no cluster it asks has monitoring, rather than say so: for a page that says enough without it. */
  hideWhenUnmonitored?: boolean
  /**
   * Left out of the page until one of its queries returns a series over the
   * time range: for a metric only some installations export (a config its
   * project maintains, that its install leaves out).
   */
  hideWhenEmpty?: boolean
}

export interface TableWidget extends WidgetBase {
  type: "table"
  query: Query
  /**
   * Unset: the columns of the type's View (else its CRD's printer
   * columns), as its list screen shows them, so the table follows the view:
   * its `used` capacity, `$usage` columns and later edits. Set it only for
   * columns this page needs and the view doesn't have.
   */
  columns?: Column[]
  /**
   * Names of actions from the type's View to offer per row, plus the
   * built-ins `edit` (the type's Form, else its YAML) and `delete`.
   * Each is enabled only when the user's AccessPolicies allow it.
   */
  actions?: string[]
  /** Offers "New" above the table: the type's Form, else a YAML editor. */
  create?: boolean
  /**
   * What clicking a row (outside its links and buttons) does. `select`
   * publishes it as `widgets.<id>.selectedRow` for other widgets to bind to;
   * `details` slides the object's detail page in from the right. Unset: nothing.
   */
  rowClick?: "select" | "details"
  /** IDs of selectable stats and charts whose active filter also applies to this table. */
  filterBy?: string[]
  /** Rows tall: more scroll inside the table. */
  pageSize?: number
  search?: boolean
  /** What it says while its query lists nothing, where that means something: "Nothing here" by default. */
  emptyText?: string
  /** Leaves the whole card out while its query lists nothing, and where no cluster serves its type. */
  hideWhenEmpty?: boolean
  /**
   * Rows grouped at first by this path's value, e.g. `$status`, under a
   * header per value that folds them away: by the shown column of that
   * path, else by the value itself. The viewer groups by another column, or
   * none, from the table's menu.
   */
  groupBy?: string
  /**
   * The order its rows start in, instead of the API server's (by name): what
   * runs first, then the newest. In place of its view's `sort`; a column the
   * viewer sorts by comes before it.
   */
  order?: OrderBy[]
}

export interface ChartWidget extends WidgetBase {
  type: "chart"
  query: Query
  groupBy: string
  chart: "bar" | "stacked"
  intents?: Record<string, Intent>
  /**
   * Clicking a group selects it: published as `widgets.<id>.value` and as a
   * filter (`groupBy` equals the value) for tables that list this chart in
   * `filterBy`. Clicking again clears it.
   */
  selectable?: boolean
  /** What it counted over time, drawn behind it: a layer per group. */
  trend?: ChartTrend
}

/**
 * A chart's groups over time, e.g. Postgres clusters by major version:
 * `count by (major) (…)`. Each series is the group its `legend` names, so
 * it takes that group's color in the chart; series of the same legend are
 * summed, across clusters too (`*`: every cluster with monitoring).
 */
export interface ChartTrend {
  /** PromQL, templated like a `timeseries` query (`range.rate`, `range.step`), values escaped for PromQL strings. */
  query: string
  /** The group each series stands for, templated with its labels as `metric`: `{{metric.major}}`, as `groupBy` gives it. */
  legend: string
  /** Whose Prometheus answers, templated. Default: the chart's query's cluster. */
  cluster?: string
  /** Which of its Prometheuses, by the name of one of its `Cluster.spec.metrics`. Default: its default. */
  source?: string
}

export interface CardsWidget extends WidgetBase {
  type: "cards"
  query: Query
  /** Of a list of Forms, only those whose types some cluster serves: a catalog of what can be created. */
  onlyAvailable?: boolean
  /** IDs of selectable stats and charts whose active filter also applies. */
  filterBy?: string[]
  /** A search box over them: by what a card says, its object's name and its `spec.keywords`. */
  search?: boolean
  /** Path whose values each get a heading, the cards that have it beneath (`spec.category`). Headings come as `order` brings their first card. */
  groupBy?: string
  /** What comes first, instead of the list's own order: by name. */
  order?: OrderBy[]
  card: {
    title: string
    subtitle?: string
    status?: string
    icon?: string
    fields?: Column[]
    /** URL template; `$detail` for the object's detail page. */
    link?: string
  }
}

/**
 * A page's own filters. Cluster and namespace aren't among them: they are the
 * top bar's scope, read as `{{scope.cluster}}` and `{{scope.namespace ?? ''}}`.
 */
export type FilterControl = "select" | "text"

export interface FilterWidget extends WidgetBase {
  type: "filter"
  control: FilterControl
  label: string
  options?: string[]
  default?: string
  /** Adds an "All" option whose value is empty. */
  allowAll?: boolean
  /**
   * Keeps the value in this browser, under the widget's id, so every Page
   * with a remembered filter of that id shares it: for something about the
   * person the portal can't know, like their GitHub login.
   */
  remember?: boolean
}

export interface MarkdownWidget extends WidgetBase {
  type: "markdown"
  content: string
}

export interface FormWidget extends WidgetBase {
  type: "form"
  /** Name of a Form. */
  form: string
}

export interface DetailWidget extends WidgetBase {
  type: "detail"
  /** A templated object; usually bound to another table's `selectedRow`. */
  source: string
  fields: Column[]
  /**
   * Path in `source` to a list, e.g. `spec.managed.roles`: shows one row per
   * item with `fields` as columns, for things an object lists rather than
   * separate objects. A map (`metadata.labels`) gives a row per key, sorted,
   * with its `key` and `value`. A row that is an object reads the one it is of
   * as `$object` (a canary's step: whether anything routes its traffic).
   */
  rows?: string
  /** With `rows`: only the items that match, their paths read off the item: the vulnerabilities a version fixes. */
  where?: Where[]
  /** With `rows`: the order they start in, instead of the list's own: a report's critical findings first. */
  order?: OrderBy[]
  /** With `rows`: a search box over them. */
  search?: boolean
  /**
   * With `rows` done one after another (a canary's steps): the path, in
   * `source`, of the index of the one it is at. Each row then reads
   * `$progress`: `Done`, `Current` or `Next`.
   */
  current?: string
  /** Left out of the page while the object lists no `rows`, or none that match (a history its controller's version doesn't keep) or, with no `rows`, has none of the `fields`. */
  hideWhenEmpty?: boolean
  emptyText?: string
}

/**
 * What pods write, followed as they do: the logs of those `query` lists,
 * merged by time, such as those of the controller that reconciles an object.
 * With `lines`, only what they say about it: `flux logs --kind --name`.
 */
export interface LogsWidget extends WidgetBase {
  type: "logs"
  /** The pods, templated: `labelSelector: app=kustomize-controller`. */
  query: Query
  /** The container read of each. Default: its first. */
  container?: string
  /**
   * Only the lines matching these conditions, read of the fields each line
   * has, as a JSON object or in logfmt (`backup=velero/nightly`):
   * `{ path: controllerKind, op: eq, value: Kustomization }`. A line that is
   * neither has only the `object` it names, where it writes one as
   * `Kafka(streaming/events)`; one with no field matches none. They are looked for in the lines the
   * viewer holds, the last thousand of each pod.
   */
  lines?: Where[]
  /** Stretches down to the bottom of the screen: for a log nothing follows, as on a detail tab. */
  fill?: boolean
  emptyText?: string
}

/** A type listed to find the children of the tree's resources. */
export interface TreeChildType {
  group: string
  version: string
  resource: string
}

/**
 * The objects another object manages, drawn as a graph the way Argo CD draws
 * an application: the root, the resources it lists, and what those own in
 * turn (Deployment → ReplicaSet → Pod), each with its state. With `owners`,
 * the source's ownership tree instead: what owns it, up to the top.
 */
export interface TreeWidget extends WidgetBase {
  type: "tree"
  /** The root object, templated: `{{object}}` on a detail tab, or a table's `{{widgets.<id>.selectedRow}}`. */
  source: string
  /** Path in `source` to the resources it manages. Unused with `owners`. */
  resources?: string
  /**
   * Draw the source's topology instead of a list it holds: what manages it,
   * one level up, with only it beneath, and everything it manages in turn,
   * the source marked (a Pod: its Deployment; a Deployment: what applied it
   * and its pods; a Kustomization: the one that applied it and its
   * inventory). What relates each type to others is its View's
   * `topology`, beside `ownerReferences`. Every object's page (but the
   * portal's own types', unless their View declares a `topology`: a
   * Cluster's) has this as its Topology tab. `resources`,
   * `entries`, `liveStatus`, `badges` and `cluster` are unused; `children`
   * replaces the types listed in the namespaces the tree reaches (Pods are
   * found by `topology.pods` instead). A node switches to its object, on its
   * Topology tab, placed where it was clicked, so the hierarchy is walked a
   * level at a time.
   */
  owners?: boolean
  /**
   * How each entry names its object. `reference` (default): fields
   * `{group, version, kind, namespace, name}`, as in Argo CD's
   * `status.resources`, or `{apiVersion, kind, name}`, as in Crossplane's
   * `spec.crossplane.resourceRefs`; without a namespace, a namespaced object
   * is in the source's. `flux`: Flux's inventory, `{id: "<namespace>_<name>_<group>_<Kind>", v: "<version>"}`.
   */
  entries?: "reference" | "flux"
  /**
   * Also show each listed resource's live status, looked up by listing its
   * type. For lists that carry no state of their own, like Flux's inventory.
   */
  liveStatus?: boolean
  /**
   * Path in `source` to the cluster those resources live in, or several, the
   * first with a value (`spec.destination.name ?? spec.destination.server`):
   * a Cluster's name or its API server's URL. Omitted, or what a cluster is
   * called from inside it (`in-cluster`, `https://kubernetes.default.svc`):
   * the source's own cluster.
   */
  cluster?: string
  /**
   * Stretches down to the bottom of the screen however small the tree, which
   * past that scrolls inside: for a tree nothing follows, as on a detail tab.
   * Otherwise it is as tall as the tree, up to the bottom of the screen.
   */
  fill?: boolean
  /** State shown on the root node, read from `source`. */
  rootBadges?: Column[]
  /** State shown on each listed resource, read from its entry in `resources`. */
  badges?: Column[]
  /**
   * Types listed, in the namespaces the resources live in, to find what they
   * own through `ownerReferences`. Omitted: ReplicaSets, Pods, Jobs and
   * EndpointSlices. Their nodes show the live object's status.
   */
  children?: TreeChildType[]
  /** Kinds left out of the graph. */
  hideKinds?: string[]
  emptyText?: string
}

/** The graph of steps an object keeps in itself: see `TopologySpec.steps`. */
export interface StepsSpec {
  /** Path in the object to its steps: a map by ID, or a list of steps with an `id`. */
  path: string
  /** Path in a step to the IDs of those it leads to: `children`. A step none leads to starts the graph. */
  next: string
  /** Path in a step to its name: `displayName`. */
  name: string
  /** Path in a step to what kind it is: `type`. */
  kind: string
  /** Icons by that kind. */
  icons?: Record<string, string>
  /** Kinds that only group others (a list of steps run together): not drawn, what they lead to following what leads to them. */
  through?: string[]
}

export type Widget =
  | StatWidget
  | TableWidget
  | ChartWidget
  | CardsWidget
  | FilterWidget
  | MarkdownWidget
  | FormWidget
  | DetailWidget
  | TreeWidget
  | CapacityWidget
  | TimeseriesWidget
  | LogsWidget

export interface PageSpec {
  title: string
  /**
   * What it is about ("Networking"): shown beside it in search, which finds it
   * by that too. Never where it sits in the sidebar, which is its Profile's to say.
   */
  category?: string
  /** Other words search finds it by: what the tool it is named after is for ("postgres" for CloudNativePG). */
  keywords?: string[]
  description?: string
  icon?: string
  /**
   * Types the Page is about. Until at least one cluster serves each of them
   * (the tool isn't installed anywhere), the Page is left out of the sidebar
   * and search; it stays reachable by URL.
   */
  requires?: TypeRequirement[]
  widgets: Widget[]
}

export type Page = Typed<PageSpec>

// ---------------------------------------------------------------- View

/**
 * Select options listed from the cluster: one per object `query` returns. In
 * a form it may read the other fields (`{{values.cluster}}`), waiting for them;
 * in an action's inputs, the object it runs on (`{{object.metadata.namespace}}`).
 */
export interface OptionsFrom {
  query: Query
  /**
   * Path to a list in the object: an option per entry of it rather than per
   * object, which `value` and `label` then read, in the list's own order
   * (`order` isn't read). Templated as the query is, and waiting alike: the
   * versions of the channel picked, `status.channels[name={{values.channel}}].entries`.
   */
  path?: string
  /** Path to each option's value, e.g. `metadata.name`. */
  value: string
  /** Path, in the object, to the one a required field starts at: a package's `status.defaultChannel`. */
  default?: string
  /** What the option shows: a path, e.g. `spec.title`, or a template read against the object. Omitted: the value. */
  label?: string
  /** What comes first: the newest revision. Omitted: by label. */
  order?: OrderBy[]
}

/** What fills a list from another object's own: see `FieldSpec.itemsFrom`. */
export interface ItemsFrom {
  /** The object they are read off, templated with `values` as `optionsFrom`'s query is. None while one of them isn't filled in. */
  object: { cluster: string; group: string; version: string; resource: string; namespace?: string; name: string }
  /** Path to its list: `spec.params`. */
  path: string
  /** Only the entries that match. */
  where?: Where[]
  /** What an entry starts as, a template read against it: `{ name: "{{name}}", value: "{{default}}" }`. */
  item: Record<string, unknown>
  /**
   * Path, in an entry, to what says it may be left empty: anything there but
   * `false`, if only an empty string (a param's `default`, a workspace's
   * `optional`). Its fields are then not required, nor start at their own defaults.
   */
  optional?: string
}

export interface FieldSpec {
  name: string
  label: string
  /**
   * `list`: a repeatable group of `fields`, reorderable, whose value is a list
   * of objects keyed by those fields' names; lists nest. A manifest's list of
   * plain values takes one field of each: `"{{values.namespaces[*].name}}"`. `icon`: an icon name.
   * `sealed`: a SealedSecret's keys, whose values are encrypted in the browser
   * for the form's cluster's Sealed Secrets controller, for the scope picked
   * and the name and namespace of the form's SealedSecret. Manifests read
   * `{{values.<name>.encryptedData}}` and, for the scope,
   * `{{values.<name>.annotations}}`: ciphertext only, nothing of a form ever
   * reads what was typed. One a form.
   */
  type: "text" | "number" | "select" | "boolean" | "textarea" | "keyvalue" | "cluster" | "namespace" | "icon" | "list" | "sealed"
  required?: boolean
  /**
   * Templated with `user`. Ignored for `cluster` and `namespace` fields: they
   * start at the top bar's scope, so no form sends anything to a place it names.
   */
  default?: unknown
  placeholder?: string
  /**
   * Focused when the form opens, so typing starts there: the first thing to
   * type, usually the name. One per form, on a `text`, `number` or `textarea`.
   * A required field before it that is still empty (the namespace) comes first.
   */
  autofocus?: boolean
  /**
   * Fills the field instead of the user: `uuid`, a random UUID made when the
   * form opens to create (an ID nobody should have to invent). Shown, never
   * typed; an edit shows the object's. On a `text` field, without a `default`.
   * For an ID the manifests use more than once (the name and a field of the
   * spec), which the server's `metadata.generateName` can't be: its suffix
   * isn't known until the object is created.
   */
  generate?: "uuid"
  help?: string
  pattern?: string
  patternMessage?: string
  /** For `text`: `cron`, a cron expression, said in words under the field as it is typed, with its next run, and refused while it isn't valid. For `textarea`: `yaml`, fields typed as YAML, which manifests read as the object they say (`parameters: "{{values.parameters}}"`): for what each object has of its own shape. */
  format?: "cron" | "yaml"
  min?: number
  max?: number
  /** For `select`: what may be picked, in this order; one with a `label` shows that, its value beside it (`{ value: 19.0-system-trixie, label: "19.0" }`). */
  options?: (string | { value: string; label: string })[]
  /**
   * For `select`: options listed from the cluster instead of `options`. For
   * `namespace`: only the namespaces these objects are in, starting at the
   * first where the top bar's isn't one (an operator's: those with an
   * OperatorGroup); any, where there are none or they may not be listed.
   */
  optionsFrom?: OptionsFrom
  /** For `list`: the fields of each item. */
  fields?: FieldSpec[]
  /**
   * For `list`: its items are another object's own list, one for each entry,
   * so none is added, removed or moved: the parameters a Pipeline declares,
   * each asked for its value. Not shown while there are none.
   */
  itemsFrom?: ItemsFrom
  /** For `list`: the item field whose text explains it, under its title. */
  itemHelp?: string
  /** Asked only while the values beside it (the form's, or its item's) match. */
  when?: Where[]
  /** For `list`: what one item is called, for "Add …" and empty states (e.g. `section`). */
  itemLabel?: string
  /** For `list`: the item field whose value titles the item's card. */
  itemTitle?: string
  /** For `namespace`: the name of the `cluster` field it depends on. */
  clusterField?: string
  section?: string
  /**
   * The `name` of the form's step it is asked in, where the form has `steps`.
   * One that names none is asked in the first.
   */
  step?: string
  /**
   * Where the value lives in the form's target object, read back when the form
   * edits an existing object. Inferred from the manifest templates when omitted.
   * For a `boolean` that switches on an object there (its `$when`), that
   * object: it is on while there is one.
   *
   * For a field of a `list`'s item: where in the item it goes, by dotted keys
   * (`authenticationRef.name`), when that isn't its own name. A `list` there
   * whose path ends in `[*]` (`values[*]`) is a list of plain values, each its
   * one field's.
   */
  path?: string
}

/** How an action shares 100 out among a list's items: see `ActionSpec.share`. */
export interface ActionShare {
  /** The list it sets, by dotted keys: `spec.traffic`. */
  path: string
  /** Where the list is as it stands, when its controller says more there: `status.traffic`, which names the revision that is the latest. Default `path`. */
  from?: string
  /** The field of an item that holds its share: `percent`. */
  amount: string
  /** The item given a share, by its fields, templates: `{ revisionName: "{{inputs.revision}}" }`. Added where the list has none like it. */
  to: Record<string, unknown>
  /** What it is given, 0 to 100, a template: `{{inputs.percent}}`. */
  give: string | number
  /** An item left with nothing goes, but for one with this field, which stays at 0: a `tag`, which has a URL of its own. */
  keep?: string
  /** Fields of the list at `from` left out of what is sent, all or only of the items that match `when`: what only its controller writes. */
  without?: { field: string; when?: Where[] }[]
}

/** Annotations an action writes on an object its own refers to: see `ActionSpec.before`. */
export interface ActionAnnotate {
  /**
   * Which object, templated against the action's own, in its cluster:
   * `{ group, kind, namespace, name }`. Without a `namespace`, the action's
   * object's own.
   */
  ref: { group?: string; kind: string; namespace?: string; name: string }
  /** Templated as `patch` is; null removes one. */
  annotations: Record<string, string | null>
  /** Only when the action's object matches (one that names it). */
  when?: Where[]
}

export interface ActionSpec {
  name: string
  label: string
  icon?: string
  /**
   * The key that runs it on the object's page, shown beside it in the actions
   * menu: a lowercase letter or a symbol. `e`, `#`, `t`, `s` and `p` are the
   * page's own (Edit, Delete, Terminal, Studio, View page); `a` opens a table
   * row's menu, and `c`, `n`, `m`, `v`, `f` are the whole screen's.
   */
  key?: string
  destructive?: boolean
  /**
   * The header of the yes or no column (`format: boolean`) it turns over
   * (Suspend and Resume: `Suspended`), which is then a checkbox to click: that
   * asks to run whichever of them the object is offered. It is one only to
   * read for who may not patch the object.
   */
  toggles?: string
  /**
   * While it is offered, the object's page has it as its main button, in
   * Edit's place, which moves into the menu: for an object that waits for
   * someone to do just that (an InstallPlan to approve). Of several, the first.
   */
  primary?: boolean
  /** Confirmation prompt (templated against the object). */
  confirm?: string
  /** Inputs collected before running; available as `inputs.<name>`. */
  inputs?: FieldSpec[]
  /**
   * A JSON merge patch template applied to the object. With a `$when`, at its
   * top or in a part of it, that is sent only when it renders to something.
   */
  patch?: Record<string, unknown>
  /**
   * A JSON merge patch template of its status, through the type's status
   * subresource: for a controller that is told what to do there (Argo
   * Rollouts' promote is `pauseConditions: null`). With `patch`, it goes
   * after it. It needs `patch` on `<type>/status`, not on the type.
   */
  status?: Record<string, unknown>
  /**
   * Sets a field whole to another object's, one picked among an input's
   * `optionsFrom`: a workload's `spec.template` to an earlier ReplicaSet's,
   * which undoes a rollout. What is sent, and shown, is the merge patch
   * between the two, what the other doesn't have removed.
   */
  replace?: {
    /** The field, by dotted keys: `spec.template`. */
    path: string
    /** What it becomes, a template: `{{picked.<input>.spec.template}}`, `picked` being the object behind an input's option. */
    with: string
    /** Paths in it left out: labels its controller wrote there. */
    without?: string[]
  }
  /**
   * Shares 100 out anew among a list's items (the revisions a Knative Service
   * sends its traffic to): one gets what is asked, and the others what is
   * left, in the proportion they have now. What is sent, and shown, is the
   * whole list, as a merge patch replaces one.
   */
  share?: ActionShare
  /**
   * With `patch`: other objects to annotate first, in this order, each only
   * once the one before took it: what a controller is asked by annotation to
   * do with what the object reads (Flux's "Reconcile with source" asks for
   * its GitRepository, then for it). Annotations are all an action writes on
   * an object that isn't its own, and it needs `patch` on each.
   */
  before?: ActionAnnotate[]
  /**
   * A manifest template of an object to create beside it instead (templated
   * against the object, as `patch` is): in its cluster, and in its namespace
   * unless the manifest names one. Name it with `metadata.generateName` to
   * run it more than once (a CronJob's "Run now" creates a Job). It needs
   * `create` on the new object's type, not `patch` on this one.
   */
  create?: Record<string, unknown>
  /**
   * Opens a Form instead, some of its fields filled in: `values`, templates of
   * the object (a Pipeline's "Start" asks for its parameters). What it creates
   * is the Form's, beside its fields, and needs `create` on its first object's type.
   */
  form?: { name: string; values?: Record<string, unknown> }
  /**
   * With `create`: the path, on the object created, of an http(s) URL that a
   * controller answers it with (Velero's DownloadRequest: `status.downloadURL`).
   * Once it is there, the user is offered to open it.
   */
  open?: string
  /** Only offered when the object matches. A `value` may be a template of the object: `{ path: status.currentPodHash, op: neq, value: "{{status.stableRS}}" }`. */
  when?: Where[]
}

/**
 * A tab on the detail page of the view's type: a grid of widgets, laid out
 * like a Page's, that bind to the object shown as `{{object}}`.
 */
export interface DetailTab {
  id: string
  label: string
  /**
   * Where it goes: `first`, before Overview, the first of those opening by
   * default (a resource's own view of itself); `afterOverview`, after it, never
   * opening by default (more about it, such as its metrics). Default `first`.
   * A tab of id `topology` replaces every object's Topology tab and goes
   * where it does, right after Overview, whatever this says.
   */
  placement?: "first" | "afterOverview"
  /** Shown only where the object's cluster serves each of these types: what a tool says of a workload, where the tool runs. */
  requires?: TypeRequirement[]
  widgets: Widget[]
}

export interface ViewSpec {
  /**
   * The type it is of. `resource: "*"` is every type of the group with no View
   * of its own, for one whose types are made by other objects (Gatekeeper's
   * constraints, a kind for each ConstraintTemplate).
   */
  target: { group: string; resource: string }
  icon?: string
  /**
   * The list's columns, replacing the type's own. Unset, as for Kubernetes'
   * own types: what `kubectl get` prints, from the table the type's API
   * server defines (a CRD's printer columns), those it keeps for `-o wide`
   * optional, with Cluster and Namespace added. Leaving it unset is the
   * preferred way: the list then follows the type. Set it only for a type
   * whose table says too little, never to restate what it prints.
   */
  columns?: Column[]
  /**
   * Columns added to the type's own, where `columns` is unset (the way to add
   * one rather than replacing them all): what the
   * server can't print, such as `$usage.cpu` and `$usage.memory`. One with
   * the header of a column of the type's takes its place (a capacity with
   * its `used` meter).
   */
  extraColumns?: Column[]
  /**
   * What the type's tables are sorted by at first: a column, by its header
   * (backups by `Started`, `descending`: the newest first). Default: as
   * listed, by namespace and name. The viewer sorts by another from its header.
   */
  sort?: { column: string; descending?: boolean }
  /**
   * The order the type's tables start in, as a table's own `order` says, which
   * takes its place: failing pods first, the rest as listed. No column is
   * marked as sorted; one the viewer sorts by, or `sort`, comes before it.
   */
  order?: OrderBy[]
  /**
   * What the type's list screen lists, a label selector the API server reads:
   * `!olm.copiedFrom` leaves out the copies OLM makes of a
   * ClusterServiceVersion in every namespace its operator watches. A
   * Namespace's Topology leaves out the same. A Page's query says its own.
   */
  labelSelector?: string
  /**
   * Has ⌘/ find the type's objects by name, `order` its place among the types
   * found (lower first). Each is listed, by its metadata, in the scope's
   * cluster and namespace: for types people look up, not for very long
   * lists (Pods, whose own list is the place to search them).
   */
  search?: { order: number }
  /**
   * Other objects its page reads, which its objects name: the workload a
   * ScaledObject scales. Each is read and watched as the user, on the page
   * alone (never for a list's rows), and `summary`, `overview` and `tabs`
   * read it as `$related.<name>`: `$related.target.status.replicas` in a
   * field, `{{object.$related.target.spec.selector.matchLabels}}` in a
   * widget. A widget that reads one that isn't there says so.
   */
  related?: RelatedObject[]
  /**
   * Of another type, the newest object that names each of this one's, in its
   * cluster and namespace: a Pipeline's last run. Columns, tables' orders and
   * `summary` read it as `$newest.<name>`. It is one list for every row, by
   * metadata and cells: only `metadata`, `$cells`, and a `$status` the cells
   * say, are there to read.
   */
  newest?: NewestObject[]
  /** Fields shown on the Overview tab of the detail page. */
  summary?: Column[]
  /**
   * Widgets on the Overview tab, under the summary, binding to the object
   * as `{{object}}` as a tab's do (a Namespace's pods, a Node's). Its
   * conditions are on the Metadata tab: one that says why it doesn't work
   * is shown here (a Pod's, that no node takes).
   */
  overview?: Widget[]
  /** Extra tabs on the detail page, placed before Overview; the first one opens by default. */
  tabs?: DetailTab[]
  actions?: ActionSpec[]
  /** How the type's objects relate to others, for every object's Topology tab. */
  topology?: TopologySpec
}

/** The newest object of a type that names one: see `ViewSpec.newest`. */
export interface NewestObject {
  /** What it is read as: `$newest.<name>`. */
  name: string
  group: string
  version: string
  resource: string
  /** Path, in its metadata, to the name of the object it is of: `metadata.labels["tekton.dev/pipeline"]`. */
  by: string
}

/** An object another names, for its page to read: see `ViewSpec.related`. */
export interface RelatedObject {
  /** What the page reads it as: `$related.<name>`. */
  name: string
  /** Path to the reference, `{apiVersion, kind, namespace, name}`: `spec.scaleTargetRef`. In the object's namespace when it names none. */
  ref?: string
  /**
   * Instead of `ref`, a template of its name, where the object says it only
   * in part, of the `refType`: a Rollout's stable ReplicaSet,
   * `{{metadata.name}}-{{status.stableRS}}`.
   */
  named?: string
  /** The type of a reference that names no `apiVersion` and `kind`. */
  refType?: { group: string; kind: string }
}

/**
 * What a type's objects manage beyond `ownerReferences`, which the Topology
 * tab always follows: the pods they run, the resources they list, the labels
 * that name them on what they apply. Nothing selects by owner, so a type
 * that runs pods says which here, or its pods are not listed.
 */
/** A type whose objects are beneath another's in its topology: see `TopologySpec.children`. */
export interface TopologyChild {
  group: string
  resource: string
  /**
   * Path, in one of them, to the name of the object it is beneath, where its
   * controller sets no `ownerReferences`: a Velero Backup's
   * `metadata.labels["velero.io/schedule-name"]`, a Restore's
   * `spec.backupName`; any of a list's, a `[*]` in it reading one (a Pod's
   * `spec.volumes[*].csi.volumeAttributes.secretProviderClass`). It is then
   * its parent on its own topology too, unless it has an owner. `kind` is
   * its kind in lower case, as names are: a Gatekeeper constraint's
   * ConstraintTemplate, with `resource: "*"`, every type of the group.
   */
  by?: string
  /**
   * The other way round: path, in the object they are beneath, to the name of
   * the one of them it names without its being owned: a Subscription's
   * `status.installedCSV`. In its namespace; its parent on its own topology
   * too, unless it has another.
   */
  named?: string
  /**
   * Path to when one began, where each replaces the one before (a schedule's
   * backups): the newest few show, the older stacked behind them. One
   * without it goes by its creation.
   */
  newest?: string
  /**
   * It keeps them without managing them (a storage location its backups):
   * by `by`, beneath it on its own topology alone, on dashed edges that stay
   * still, each by itself.
   */
  holds?: boolean
}

/** A field shown on a node of a topology. */
export interface TopologyBadge {
  label: string
  path: string
  /** `status`: coloured by what it says, as a status column is. */
  format?: "status"
}

export interface TopologySpec {
  /**
   * The selector of the pods it runs, templated against it as `{{object}}`,
   * as a widget query's `labelSelector` is: `{{object.status.selector}}` (a
   * scale subresource's, as an Alertmanager's),
   * `{{object.spec.selector.matchLabels}}` (a map becomes `k=v,…`), or
   * `cnpg.io/cluster={{object.metadata.name}}`. Pods beneath it are listed
   * with it, in its namespace.
   */
  pods?: string
  /**
   * With `pods`: what tells them apart where each runs something else (the
   * steps of a workflow), a path in a pod, and what one is called: `{ by:
   * 'metadata.annotations["workflows.argoproj.io/node-name"]', kind: Step }`.
   * Its Logs tab then lists each by itself, the first to run first.
   */
  podGroups?: { by: string; kind: string }
  /**
   * The steps it goes through, which it keeps itself (an Argo Workflow's
   * `status.nodes`): on its own topology they take the place of its `pods`,
   * each after all those that lead to it. A step whose ID a pod carries at
   * `by` is that pod, named by the step; one that runs none (a wait, one
   * skipped) opens nothing. `badges` are read from each step. Pods of no step
   * are drawn as they are, as all of them are on any other object's topology.
   */
  steps?: StepsSpec & { by: string; badges?: Column[] }
  /**
   * The selector of the pods it sends to without managing them, templated as
   * `pods` is: a Service's `{{object.spec.selector}}`. On its own topology
   * they're beneath it, linked dashed; elsewhere they're under what manages
   * them, so they're never drawn twice.
   */
  selects?: string
  /**
   * Path to the workload it scales without managing it, a reference
   * `{apiVersion, kind, name}`: a ScaledObject's `spec.scaleTargetRef`, a
   * Deployment when it says no kind. On its own topology it is beneath it,
   * on a dashed edge that stays still, with what it runs beneath in turn;
   * elsewhere it's under what manages it.
   */
  scales?: string
  /**
   * What it sends traffic to, named in its rules (an HTTPRoute's backends):
   * on its own topology they're beneath it, linked dashed and labelled, each
   * with what it `selects` (a Service's pods) beneath in turn. On theirs, it
   * is beside what manages them, its traffic flowing to them, where it is in
   * their namespace.
   */
  sendsTo?: {
    /** Path to its rules: `spec.rules`; one object is one rule (a TraefikService's `spec.weighted`). */
    rules: string
    /** Path in a rule to what it sends to, a reference `{group, kind, namespace, name}` or a list of them, `apiVersion` standing for `group`: `backendRefs`, a Knative Trigger's `subscriber.ref`. Several paths where it names them apart: an OpenShift Route's `[to, alternateBackends]`. */
    refs: string | string[]
    /** The kind of a reference that names none (Gateway API's default: `Service`). */
    kind?: string
    /** The group of a reference's kind when it names none, by kind: a Traefik route's `TraefikService: traefik.io`. */
    groups?: Record<string, string>
    /**
     * The edge's label: each of a rule's `items` (`matches`) read at `path`
     * (`path.value`), joined; without `items`, the rule's own (a Traefik
     * route's `match`).
     */
    label?: { items?: string; path: string }
    /**
     * What a rule's traffic passes on its way, in order (a Traefik route's
     * `middlewares`): drawn between it and what it sends to, so a rule reads
     * route → middleware → … → service. References as `refs`', of `kind`
     * when they name none. A name with `@`, here or in `refs`, is another
     * provider's (Traefik's `redirect@file`), not an object, and is left out.
     */
    through?: { refs: string; kind: string }
  }
  /**
   * Fields its node shows beside its status on any topology, a value each
   * (a list joined): a Traefik route's entry points, a Middleware's type.
   */
  badges?: TopologyBadge[]
  /**
   * It says little by itself (a Knative Configuration): an object beneath it
   * shows what is above it too, so a revision's topology starts at its Service.
   */
  passthrough?: boolean
  /**
   * It isn't drawn between its owner and what it manages (a ReplicaSet): its
   * pods are beneath its Deployment, and the Deployment above them. One with
   * no owner is drawn, as is the one whose topology it is.
   */
  skipped?: boolean
  /**
   * When an object of it is history, replaced by a sibling of the same kind
   * (a Knative Revision no route sends to): stacked behind
   * the active one, a layered card a `+` unfolds, so it takes no room.
   */
  history?: Where[]
  /**
   * When an object of it is done, replaced by nothing (a Job that completed):
   * siblings of the same kind that are stack together, the first by `sort` in
   * front, in its place among the rest, as `history` does.
   */
  finished?: Where[]
  /**
   * How its objects are ordered among siblings of the same kind, before
   * their names: a Job's running ones first, then the newest.
   */
  order?: OrderBy[]
  /**
   * Path to the resources it lists as managed: Flux's
   * `status.inventory.entries`, Argo CD's `status.resources`; or to the one
   * it names (a Cluster API Machine's `spec.infrastructureRef`). Where it lists
   * none (a HelmRelease of a Flux that kept no inventory yet), what `labels`
   * finds stands in. Or to the one it names (an OpenShift Machine's
   * `status.nodeRef`).
   */
  resources?: string
  /** How `resources` names each object: see `TreeWidget.entries`. */
  entries?: "reference" | "flux"
  /** State shown on each of `resources` beside its own status, read from its entry: whether Argo CD has it in sync. */
  resourceBadges?: TopologyBadge[]
  /**
   * Path to the cluster `resources` live in, where that may not be its own
   * (an Argo CD application's destination): see `TreeWidget.cluster`. All
   * beneath it is read there. Beneath another object, one whose resources are
   * elsewhere shows by itself: its own topology has them.
   */
  cluster?: string
  /**
   * The labels on what it applies that name it: its name, and its namespace
   * where that isn't theirs (Flux's `kustomize.toolkit.fluxcd.io/name` and
   * `/namespace`). It is the parent of an object with no owner carrying
   * them, and those found beneath it are its children.
   */
  labels?: { name: string; namespace?: string }
  /**
   * The annotation on what it applies that names it, where no label does
   * (Argo CD's tracking id). `pattern` reads it, by its groups: `name`, and
   * where the annotation says them `namespace` (else `namespace` here) and
   * `ofKind` and `ofName`, the object it was written for: copied onto another,
   * it says nothing. It is the parent of an object with no owner, nor label
   * naming one, that carries it. It alone is read, never a list to find it:
   * from the object's cluster where that serves its type, else from the only
   * one that does. Of several, it is named without being read.
   */
  annotation?: { key: string; pattern: string; namespace?: string }
  /**
   * Where what it applies by `labels` lives, templated as `pods` is, when
   * not its own namespace: `{{object.spec.targetNamespace ?? object.metadata.namespace}}`.
   * That namespace is listed for them.
   */
  namespace?: string
  /**
   * The types of its own beneath it, which no topology lists by itself
   * (custom resources: a Certificate's CertificateRequests, a Velero
   * Schedule's Backups): in its namespace, by their `ownerReferences` or `by`
   * a field of theirs that names it. Theirs are beneath them in turn.
   */
  children?: TopologyChild[]
  /**
   * The namespace it holds, templated as `pods` is: a Namespace's
   * `{{object.metadata.name}}`. Everything there that nothing in it manages
   * is beneath it, each with what it manages in turn (a Deployment, its
   * pods), listed for every namespaced type the cluster
   * serves but `NAMESPACE_SKIPPED`.
   */
  contains?: string
  /**
   * The pods it hosts without managing them, a `where` on every pod in its
   * cluster, templated as `pods` is: a Node's
   * `[{ path: spec.nodeName, op: eq, value: "{{object.metadata.name}}" }]`.
   * On its own topology they're beneath it, on dashed edges that stay still
   * (it holds them); elsewhere they're under what manages them.
   */
  hosts?: Where[]
  /**
   * The cluster it stands for, templated as `pods` is: a portal Cluster's
   * `{{object.metadata.name}}`. That cluster's Nodes are beneath it, each
   * opening there.
   */
  nodesIn?: string
}

export type View = Typed<ViewSpec>

// ---------------------------------------------------------------- Form

/**
 * A page of a form asked one after another: its fields (those whose `step` is
 * its `name`) are checked by Next before the next opens, and the last step
 * submits.
 */
export interface FormStep {
  name: string
  title: string
  description?: string
}

export interface FormSpec {
  title: string
  /** Other words search finds it by, as a Page's. */
  keywords?: string[]
  description?: string
  icon?: string
  category?: string
  /**
   * Offer this form as the "Create" action on lists of this type. With
   * `resource: "*"`, of any type of the group, whose first manifest's `kind`
   * may then be a field: `kind: "{{values.kind}}"`.
   */
  target?: { group: string; resource: string }
  /**
   * The objects of its type it edits, where another form makes the others: a
   * Rollout with a canary, one with blue-green. Unset: any of its kind.
   */
  edits?: Where[]
  /**
   * Types it needs besides its `target`'s, which counts by itself: those of a
   * Form with no target. Until at least one cluster serves each, search and
   * Self-service leave it out; it stays reachable by URL and in the Studio.
   */
  requires?: TypeRequirement[]
  fields: FieldSpec[]
  /**
   * Asks the fields a step at a time, in this order, rather than all at once.
   * Unset: one page of every field.
   */
  steps?: FormStep[]
  /** Target cluster (templated, usually `{{values.cluster}}`). */
  cluster: string
  /**
   * Manifest templates, rendered against `values` and `user`. Each object
   * created is annotated `portal.kubernetic.com/form: <this form>`; the first is
   * the primary object. One with `metadata.generateName` in place of a name
   * is named by the server, that prefix and a suffix (with neither, the
   * prefix is its kind): for what nobody should have to name. An ID the
   * manifests repeat elsewhere is a field with `generate: uuid` instead.
   * `$when` on a manifest creates it only when that renders to something, and
   * on an object inside one keeps that part (`secretRef: { $when: "{{values.secret ?? ''}}", name: … }`).
   * Primary objects this form created (and only those)
   * offer "Edit" through it: fields are read back from them and the objects
   * created with them, fields that place the object (cluster, namespace, name)
   * are locked, saving applies the manifests and deletes what this form
   * created that a `$when` now switches off.
   */
  resources: K8sObject[]
}

export type Form = Typed<FormSpec>

// ---------------------------------------------------------------- AccessPolicy

export type Verb = "get" | "list" | "watch" | "create" | "update" | "patch" | "delete"

export interface AccessRule {
  clusters: string[]
  /** Omitted: all namespaces and cluster-scoped resources. */
  namespaces?: string[]
  apiGroups: string[]
  resources: string[]
  verbs: (Verb | "*")[]
}

/** Who an object applies to: a user, or every member of a group, as named in the IdP token. */
export interface Subject {
  kind: "Group" | "User"
  name: string
}

export interface AccessPolicySpec {
  description?: string
  subjects: Subject[]
  rules: AccessRule[]
  ui?: {
    /** Page names (globs) this policy makes visible. */
    pages?: string[]
    /** Grants access to the Studio (editing Pages, Views, Forms). */
    studio?: boolean
  }
}

export type AccessPolicy = Typed<AccessPolicySpec>

/**
 * Who gets a Profile: a user or group from the IdP token, or everyone an
 * AccessPolicy is for, so a role's members are listed once, on its policy.
 */
export type ProfileSubject = Subject | { kind: "AccessPolicy"; name: string }

// ---------------------------------------------------------------- Profile

export interface ProfileItem {
  /** Name of a Page, shown with its own title and icon. Left out for users whose AccessPolicies don't make it visible. */
  page: string
}

export interface ProfileSection {
  title: string
  items: ProfileItem[]
}

/**
 * A sidebar layout for a role: which sections it shows and which Pages each
 * lists, in order, each with its own title and icon. It arranges the Pages a user can already see and grants
 * nothing; a Page it leaves out is still reachable by URL and search. Users
 * matching several Profiles switch between them at the top of the sidebar;
 * users matching none fall back to the `default` one.
 */
export interface ProfileSpec {
  displayName: string
  description?: string
  icon?: string
  /** Who gets this Profile. Omitted or empty: everyone. */
  subjects?: ProfileSubject[]
  /**
   * The Profile its subjects start on until they pick another, and the
   * fallback for users no Profile is for. At most one Profile should set it;
   * if several do, the first by `order` wins.
   */
  default?: boolean
  /** Position in the switcher, ascending; with no `default` Profile, the first is where a user starts. Omitted: after those that set it. */
  order?: number
  sections: ProfileSection[]
  /** Show the Explore section listing the fleet's clusters. Default `false`. */
  explore?: boolean
}

export type Profile = Typed<ProfileSpec>

// ---------------------------------------------------------------- Cluster

export type ClusterEnvironment = "production" | "staging" | "development" | "management"

export interface ClusterSpec {
  displayName: string
  provider: "gke" | "eks" | "aks" | "kind" | "k3s" | "openshift"
  region: string
  environment: ClusterEnvironment
  /** The API server's URL: where oidc mode reaches it (the hub excepted, reached in-cluster). */
  server: string
  /** Base64 PEM of the API server's CA, as a kubeconfig's `certificate-authority-data`. Omitted: the system's roots. */
  caData?: string
  /** How the hub reaches it in oidc mode. Only `oidc` (the default) is built; `agent` is designed. */
  access?: { mode: "oidc" | "agent" }
  /**
   * Where its metrics are queried: a Service answering the Prometheus HTTP API,
   * reached through the API server's service proxy as the user, or on
   * OpenShift its querier's Route, at its host with the user's credentials.
   * Chosen when the cluster is set up, from what discovery finds; omitted: none.
   */
  /**
   * Several, for what one doesn't scrape: an operator's own (Crunchy PGO's
   * `crunchy-prometheus`). A widget's or a trend's `source` picks one by its
   * name; without one, or one a cluster doesn't name, the `default` answers.
   * Whoever edits Clusters says where they are: a request names a source,
   * never a Service.
   */
  metrics?: ClusterMetricsSource[]
}

/** A Prometheus of a cluster's: exactly one of `service` and `route`. */
export interface ClusterMetricsSource {
  /** As widgets' `source` names it: `namespace/name` of its Service or Route (as discovery names it, `postgres-operator/crunchy-prometheus`), or a DNS label of one's own. */
  name?: string
  kind: "prometheus" | "thanos"
  /** What answers queries that name no source (or one the cluster doesn't name). At most one; unmarked, the only one. */
  default?: boolean
  service?: ServiceRef
  route?: RouteRef
}

export interface ClusterStatus {
  phase: "Ready" | "Degraded" | "Unreachable"
  kubernetesVersion?: string
  nodeCount?: number
  podCount?: number
  lastHeartbeat?: string
  message?: string
  /** `LoginRequired` while the user's login to it has expired (run locally): signing in again fixes it. */
  reason?: "LoginRequired"
  /**
   * The types it serves outside Kubernetes' core groups, as kubectl names
   * (`applications.argoproj.io`); what Pages and widgets `require`. Kept from
   * the last answer while it is unreachable.
   */
  resourceTypes?: string[]
}

export type Cluster = Typed<ClusterSpec, ClusterStatus>

// ---------------------------------------------------------------- Theme

/** Built-in palettes a Theme can start from (see `lib/theme.ts`). */
export const THEME_PRESETS = ["neutral", "indigo", "blue", "violet", "teal", "green", "orange", "rose"] as const
export type ThemePreset = (typeof THEME_PRESETS)[number]

/** Any CSS color: `#4f46e5`, `rgb(…)`, `oklch(0.51 0.26 277)`, `hsl(…)`. */
export interface ThemeColors {
  /** Main action color: primary buttons, active navigation, focus rings. */
  primary?: string
  /** Text on `primary`. Omitted: black or white, whichever reads better. */
  primaryForeground?: string
  /** What is behind the page's card: around it, and the sidebar. */
  background?: string
  /** The page's card, and the cards, popovers and menus on it. */
  card?: string
  /** Text. */
  foreground?: string
  /** Quiet fills: secondary buttons, hovered rows and menu items, tracks. */
  muted?: string
  /** Secondary text: descriptions, placeholders, column headers. */
  mutedForeground?: string
  /** Borders, dividers and inputs' outlines. */
  border?: string
}

export interface ThemeSpec {
  displayName: string
  description?: string
  /**
   * Palette to start from: its action color and its surfaces (background,
   * cards, text, borders), each tinted its own way in light and dark mode.
   * `light`/`dark` override it. Omitted: `indigo`.
   */
  preset?: ThemePreset
  /** Palette the surfaces come from, when not `preset`'s: `neutral` for plain grays. */
  surfaces?: ThemePreset
  light?: ThemeColors
  dark?: ThemeColors
  /** Corner radius, a CSS length (e.g. `0.5rem`). */
  radius?: string
  /** The theme users get until they pick another. At most one Theme should set it. */
  default?: boolean
}

export type Theme = Typed<ThemeSpec>
