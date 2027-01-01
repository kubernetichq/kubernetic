// Kubernetes API shapes as the IDP backend exposes them. The backend is a thin,
// multi-cluster proxy over the Kubernetes API: every object is a real
// Kubernetes object, and every list may fan out across clusters.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface OwnerReference {
  apiVersion: string
  kind: string
  name: string
  uid: string
  controller?: boolean
}

export interface ObjectMeta {
  name: string
  /** What the server named the object from, when it was created without a name. */
  generateName?: string
  namespace?: string
  uid?: string
  resourceVersion?: string
  generation?: number
  creationTimestamp?: string
  deletionTimestamp?: string
  labels?: Record<string, string>
  annotations?: Record<string, string>
  ownerReferences?: OwnerReference[]
  finalizers?: string[]
}

export interface K8sObject {
  apiVersion: string
  kind: string
  metadata: ObjectMeta
  spec?: any
  status?: any
  [key: string]: any
}

/** A custom resource with a typed spec and status. */
export type Typed<Spec, Status = unknown> = {
  apiVersion: string
  kind: string
  metadata: ObjectMeta
  spec: Spec
  status?: Status
}

/** An object returned by the IDP API, tagged with the cluster it lives in. */
export type ClusterObject<T extends K8sObject = K8sObject> = T & {
  $cluster: string
  /**
   * On the IDP's own objects on the hub: `original` when the IDP serves the
   * built-in it ships with, `customized` when a hub object replaces one.
   */
  $builtIn?: "original" | "customized"
  /**
   * In a list: its row in the type's table, as its API server prints it for
   * `kubectl get`, each cell by its column's name (see `TableColumn`).
   */
  $cells?: Record<string, unknown>
  /** When those cells were printed, where one holds a time relative to then (`14 (2m ago)`): what it is counted on from. */
  $printedAt?: string
  /** Where a view's `newest` is read: the newest object of another type that names it, by name (`useNewest`). */
  $newest?: Record<string, ClusterObject | undefined>
  /** On an object's page only: the objects its view's `related` names, by name (`useRelated`). */
  $related?: Record<string, ClusterObject>
}

/**
 * A column of a type's table, as its API server defines it for `kubectl get`:
 * what Kubernetes prints for its own types, and a CRD's printer columns.
 */
export interface TableColumn {
  name: string
  /** `string`, `integer`, `number`, `boolean` or `date`. */
  type: string
  /** `name` for the column that holds the object's name. */
  format?: string
  description?: string
  /** Above 0, `kubectl get` shows the column with `-o wide` only. */
  priority?: number
}

export interface PrinterColumn {
  name: string
  type: string
  jsonPath: string
  priority?: number
}

/** A discovered API resource, as returned by `kubectl api-resources`. */
export interface ResourceType {
  group: string
  version: string
  resource: string
  kind: string
  namespaced: boolean
  shortNames?: string[]
  categories?: string[]
  printerColumns?: PrinterColumn[]
  /** Served by the Kubernetes core rather than by a CRD. */
  builtin: boolean
}

/** Identifies a resource type in a cluster; `cluster` may be a glob or `*` for fan-out. */
export interface TypeRef {
  cluster: string
  group: string
  version: string
  resource: string
}

export interface ListQuery extends TypeRef {
  namespace?: string
  labelSelector?: string
  /** Only the objects of this name: see `Query.named`. */
  named?: string
  /**
   * Each object's metadata and its row's cells alone (the backend's
   * `metadataOnly`): what a list asks when nothing it is shown by reads
   * more (`lib/slim.ts`). A cache entry apart, which never stands in for an
   * object (`fromCachedLists`), and which a whole list of the same query
   * already cached serves instead (`useResourceList`).
   */
  metadataOnly?: boolean
}

/**
 * Marks a ref as asking for its object whole, even of a type served by its
 * metadata alone (a Secret: `metadataOnly`). A symbol, so that no Page,
 * View or Form can set it: what they say is YAML, which has none, and
 * reaches the API as it is written. Only code sets it, through `wholeRef`,
 * and only two places do: the YAML tab, and an edit (as YAML, or through the
 * Form that created it).
 */
export const WHOLE: unique symbol = Symbol("whole")

export interface ObjectRef extends TypeRef {
  namespace?: string
  name: string
  [WHOLE]?: true
}

/** `ref`, asking for its object whole: see `WHOLE`. */
export function wholeRef(ref: ObjectRef): ObjectRef {
  return { ...ref, [WHOLE]: true }
}

export interface ClusterError {
  cluster: string
  status: number
  /** `LoginRequired`: the user's login to the cluster has expired; `api.login` renews it. */
  reason?: string
  message: string
}

export interface ListResult<T extends K8sObject = K8sObject> {
  items: ClusterObject<T>[]
  /** The columns of the type's table, as the clusters that answered print it. Each item's row is its `$cells`. */
  columns?: TableColumn[]
  /** Clusters that failed during a fan-out list. The list is partial when non-empty. */
  errors: ClusterError[]
  /**
   * The list's resourceVersion in each cluster that answered: where a watch
   * starts to see every change after it. Opaque; never compare two.
   */
  resourceVersions: Record<string, string>
}

/**
 * Watches what a list returned, from the resourceVersions it returned; `name`
 * narrows it to one object. Only the clusters in `resourceVersions` are watched.
 */
export interface WatchTarget extends ListQuery {
  name?: string
  /** The object named, whole: see `WHOLE`. */
  [WHOLE]?: true
  resourceVersions: Record<string, string>
}

export interface WatchEvent {
  type: "ADDED" | "MODIFIED" | "DELETED" | "BOOKMARK"
  cluster: string
  /** How far the watch has come in `cluster`: where to resume from. */
  resourceVersion?: string
  /** The object after the change; for DELETED, its last state. None for a BOOKMARK. */
  object?: ClusterObject
}

export interface LogStreamHandlers {
  /** New lines, each prefixed with its RFC 3339 timestamp, in the order the container wrote them. */
  onLines(lines: string[]): void
  /** The container stopped writing: it exited or restarted. The stream is over. */
  onEnd(): void
  /** The stream is over: 403 without `get` on `pods/log`, 400 when the container isn't running. */
  onError(err: ApiError): void
}

export interface WatchHandlers {
  onEvent(e: WatchEvent): void
  /**
   * The watch is over. 410: the versions are too old, list again. 403: the
   * user may list but not watch. 503: the connection to the backend dropped.
   */
  onError(err: ApiError): void
}

export class ApiError extends Error {
  readonly status: number
  readonly reason: string
  /** On a `LoginRequired` error, the cluster to sign in to again with `api.login`. */
  readonly cluster?: string

  constructor(status: number, reason: string, message: string, cluster?: string) {
    super(message)
    this.status = status
    this.reason = reason
    this.cluster = cluster
  }
}

export interface User {
  username: string
  displayName: string
  email: string
  groups: string[]
}

/**
 * An interactive process in a container, attached with a TTY. Over the wire it
 * is a WebSocket speaking `v5.channel.k8s.io`: stdin, stdout, resize and the
 * exit status each on their own channel. Output already carries the TTY's echo.
 */
export interface ExecSession {
  write(data: string): void
  resize(cols: number, rows: number): void
  close(): void
  /** Output sent before the first listener is kept for it. Returns a function that stops listening. */
  onData(listener: (data: string) => void): () => void
  /** The process ended, or the connection did; `code` is its exit status. */
  onExit(listener: (code: number) => void): () => void
}

/**
 * A port of a Service, as the API server's service proxy names it:
 * `/api/v1/namespaces/{namespace}/services/{scheme}:{name}:{port}/proxy/`.
 */
export interface ServiceRef {
  namespace: string
  name: string
  /** The port's name, or its number. */
  port: string
  /** Omitted: `http`. */
  scheme?: "http" | "https"
}

/**
 * OpenShift's Route to its own querier (`openshift-monitoring/thanos-querier`),
 * queried at `https://{host}` with each user's own credentials, which the
 * service proxy would drop. The host and the router's CA are recorded when
 * the cluster is set up: those allowed to query may read neither.
 */
export interface RouteRef {
  namespace: string
  name: string
  host: string
  /** Base64 PEM of the router's CA. Omitted: the system's roots. */
  caData?: string
}

/** A cluster the IDP reaches by name before a `Cluster` registers it: the hub, and in kubeconfig mode each context. */
/**
 * What an installation on a cluster (oidc mode) may reach, and how much of it
 * is used (`GET /api/license`). Without a license key, the free allowance:
 * the hub and one more cluster, those registered first.
 */
/** What the portal's last check for a newer version found (`GET /api/updates`). */
export interface Updates {
  /** A check has answered: with no `latest`, this version is the latest. False while checks are off (`updates.check`) and until one answers. */
  checked: boolean
  /** A newer version than the one running, when one is out. */
  latest?: Update
}

export interface Update {
  /** X.Y.Z */
  version: string
  /** Its section of the changelog, Markdown. */
  notes: string
  /** Its GitHub Release: the notes, and every download. */
  url: string
  /** The desktop app for this platform: only in the desktop app. */
  download?: { url: string; minimumOs?: string }
  /** The package manager that installed the desktop app ("Homebrew", "your package manager"), to update it with: there is no `download` then. */
  managedBy?: string
  /** The desktop app is still finding out how it is updated: it says none of these yet. */
  undecided?: boolean
  /** The app can install it in its own place and reopen: the desktop app, where it may write. */
  installable?: boolean
  /** How far installing it has got, once asked for. */
  install?: UpdateInstall
}

export interface UpdateInstall {
  /** After `restarting` the app quits and the new version opens. `failed` left the app as it was. */
  phase: "downloading" | "installing" | "restarting" | "failed"
  /** How much is downloaded, 0 to 100. */
  percent: number
  /** Why it failed. */
  error?: string
}

export interface License {
  /** Without a license key: the free allowance. */
  free: boolean
  clusters: {
    /** How many clusters it reaches, the hub's own included. */
    limit: number
    /** How many are registered with it, the hub's own included. Past the limit, the oldest are reached. */
    registered: number
  }
}

export interface ClusterCandidate {
  /** What its `Cluster` must be named. */
  name: string
  server: string
  /** Guessed from the server's URL. */
  provider: "gke" | "eks" | "aks" | "kind" | "k3s" | "openshift"
  hub: boolean
}

/**
 * A Service that looks like it answers the Prometheus HTTP API, found on a
 * cluster as the user, or, on OpenShift, its Route to its own querier.
 * Exactly one of `service` and `route`.
 */
export interface MetricsCandidate {
  service?: ServiceRef & { scheme: "http" | "https" }
  /** Its `host` is empty when the user may not read the Route. */
  route?: RouteRef
  kind: "prometheus" | "thanos"
  /** It answered the Prometheus API, as the user. */
  reachable: boolean
  version?: string
  /** Why it isn't reachable. */
  message?: string
}

/** A cluster's Sealed Secrets controller, by its Service, and the public certificate values are sealed with for it. */
export interface SealingController {
  namespace: string
  name: string
  /** In PEM. */
  certificate?: string
  /** Why there is none. */
  message?: string
}

/** A PromQL range query, as Prometheus' `/api/v1/query_range` takes it. */
export interface RangeQuery {
  /** The name of one of the Cluster's `spec.metrics`; omitted: its default. */
  source?: string
  query: string
  /** Unix seconds. */
  start: number
  end: number
  /** Seconds. */
  step: number
}

/** What a range query answers: a series per label set, each value `[unix seconds, "number"]`. */
export interface PromMatrix {
  resultType: "matrix"
  result: { metric: Record<string, string>; values: [number, string][] }[]
}

/**
 * What a port is forwarded to, as `kubectl port-forward` names it: exactly one
 * of a pod, a Service (its port, to the target port on one of its pods) or a
 * label selector (a workload's: one of the pods it picks).
 */
export interface PortForwardTarget {
  cluster: string
  namespace: string
  pod?: string
  service?: string
  selector?: string
  /** A number, or a port's name: the Service's, else a container's. */
  port: string
  /** What it is forwarded for, to show: `deployment/web`. */
  object?: string
}

/** A license or notice file of a package, as written. */
export interface LicenseFile {
  name: string
  text: string
}

/** A third-party package the binary carries: a Go module it links or an npm package its UI bundles. */
export interface LicensedPackage {
  /** The Go module's path or the npm package's name. */
  name: string
  version: string
  ecosystem: "go" | "npm"
  /** In SPDX's terms (MIT, Apache-2.0); empty when neither its files nor its package.json tell. */
  license: string
  files: LicenseFile[]
}

/** GET /api/licenses: Kubernetic's own license and NOTICE, and every third-party package's license files. */
export interface LicenseNotices {
  notice: string
  /** LICENSE: Apache-2.0, but for ee/. */
  license: string
  /** ee/LICENSE: the Kubernetic Enterprise Edition License. */
  eeLicense: string
  packages: LicensedPackage[]
}

/**
 * A port on the user's machine forwarded to a pod, run locally: it listens
 * on 127.0.0.1 until stopped or the portal exits. A Service's or a
 * workload's moves to another pod when its own goes, keeping its port.
 */
export interface PortForward {
  id: string
  target: PortForwardTarget & { object: string }
  address: string
  /** 0 until it listens. */
  localPort: number
  /** The pod connections go to; none while it finds one. */
  pod?: string
  podPort: number
  phase: "Starting" | "Active" | "Reconnecting" | "Failed"
  /** Why it is reconnecting or failed. */
  message?: string
  /** The last connection that failed, such as nothing listening on the pod's port. */
  lastError?: string
  started: string
}
