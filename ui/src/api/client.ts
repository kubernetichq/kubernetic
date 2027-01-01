// The API layer. Every call maps 1:1 to an endpoint of the IDP backend, which
// proxies the Kubernetes API of every registered cluster. The app talks to the
// real backend over HTTP (`./http`); Storybook and `pnpm dev:demo` plug in the
// in-memory fake (`./fake/server`). Nothing above this file knows which.

import type { EffectiveAccess } from "@/lib/access"
import { WHOLE, type ClusterCandidate, type ClusterObject, type ExecSession, type PortForward, type PortForwardTarget, type K8sObject, type License, type LicenseNotices, type ListQuery, type ListResult, type LogStreamHandlers, type MetricsCandidate, type ObjectRef, type PromMatrix, type RangeQuery, type ResourceType, type SealingController, type Updates, type User, type WatchHandlers, type WatchTarget } from "./types"

export interface Backend {
  /** GET /api/whoami — the caller and their effective AccessPolicies. */
  whoami(): Promise<{ user: User; access: EffectiveAccess }>
  /**
   * POST /api/clusters/{cluster}/login — after a `LoginRequired` error, renews
   * the user's login to the cluster (kubeconfig mode: `gcloud auth login` and
   * the like, or OpenShift's web login, through the browser). Resolves once
   * they have signed in.
   */
  login(cluster: string): Promise<void>
  /** GET /api/clusters/{cluster}/discovery */
  discovery(cluster: string): Promise<ResourceType[]>
  /**
   * GET /api/setup/clusters — the clusters the IDP reaches by name, which a
   * `Cluster` of that name would register: the hub first, then, in kubeconfig
   * mode, every other context.
   */
  clusterCandidates(): Promise<ClusterCandidate[]>
  /**
   * GET /api/license — how many clusters the installation reaches, the hub's
   * own included, and how many are registered. Null where nothing is limited
   * (a 404): run locally, every cluster is free.
   */
  license(): Promise<License | null>
  /**
   * GET /api/updates — whether a newer version is out, as the portal's last
   * check (at start, then daily) found. Never an error for a check that
   * failed: it says nothing then.
   */
  updates(): Promise<Updates>
  /**
   * POST /api/updates/check — checks now, because the user asked, and answers
   * what `updates` then does. Run locally only; an error when it fails.
   */
  checkUpdates(): Promise<Updates>
  /**
   * POST /api/updates/install — starts installing the newer version in the
   * app's place, where `latest.installable`; `updates` says how far it has
   * got. Then the app quits and the new one opens.
   */
  installUpdate(): Promise<void>
  /**
   * GET /api/clusters/{cluster}/metrics/discovery — the Services that look like
   * a Prometheus or Thanos Querier, best first, each asked through the API
   * server's service proxy, as the user. Records nothing. 403 without list on
   * Services in every namespace.
   */
  discoverMetrics(cluster: string): Promise<MetricsCandidate[]>
  /**
   * GET /api/clusters/{cluster}/sealing/controllers — the cluster's Sealed
   * Secrets controllers and their public certificates, read through the API
   * server's service proxy, as the user. Sealing itself is the browser's
   * (`lib/seal.ts`): no value to seal is ever sent.
   */
  sealingControllers(cluster: string): Promise<SealingController[]>
  /**
   * GET /api/clusters/{cluster}/metrics/query_range?query=&start=&end=&step= —
   * PromQL on the Prometheus the cluster's `Cluster` names in `spec.metrics`
   * (`&source=`: the entry of that name, else its `default`),
   * through the API server, as the user. 404 without monitoring set up.
   */
  queryRange(cluster: string, q: RangeQuery): Promise<PromMatrix>
  /** GET /api/clusters/{cluster|glob}/resources/{group|core}/{version}/{resource}?namespace=&labelSelector=&name= */
  list(q: ListQuery): Promise<ListResult>
  /** GET /api/clusters/{cluster}/resources/{group|core}/{version}/{resource}/{name}?namespace= */
  get(ref: ObjectRef): Promise<ClusterObject>
  /** POST /api/clusters/{cluster}/objects */
  create(cluster: string, obj: K8sObject): Promise<ClusterObject>
  /** PUT /api/clusters/{cluster}/objects */
  update(cluster: string, obj: K8sObject): Promise<ClusterObject>
  /**
   * PATCH /api/clusters/{cluster}/objects: server-side apply as field manager
   * `kubernetic`. Creates the object if missing; otherwise merges the
   * fields it sets and leaves the rest alone. How Forms save edits.
   */
  apply(cluster: string, obj: K8sObject): Promise<ClusterObject>
  /** PATCH …/{name}?namespace= with a JSON merge patch */
  patch(ref: ObjectRef, patch: Record<string, unknown>): Promise<ClusterObject>
  /** PATCH …/{name}?subresource=status with a JSON merge patch of its status: `{ status: … }`, which needs `patch` on `<type>/status`. */
  patchStatus(ref: ObjectRef, status: Record<string, unknown>): Promise<ClusterObject>
  /** DELETE …/{name}?namespace= */
  remove(ref: ObjectRef): Promise<void>
  /** GET …/pods/{name}/log?namespace=&container= — the last lines, each prefixed with its timestamp. `previous` (&previous=true): those of its run before it last restarted, 400 when they are gone. */
  logs(ref: ObjectRef, container: string, previous?: boolean): Promise<string[]>
  /**
   * GET /api/clusters/{cluster}/pods/{namespace}/{name}/exec?container=&command=,
   * upgraded to a WebSocket the backend relays to the cluster as the user.
   * Resolves once the process is attached; 403 without `create` on `pods/exec`.
   */
  exec(ref: ObjectRef, container: string, command: string[]): Promise<ExecSession>
  /**
   * GET /api/licenses — Kubernetic's license and NOTICE, and the license
   * files of every third-party package the binary carries. 404 for a binary
   * built without them.
   */
  licenses(): Promise<LicenseNotices>
  /** GET /api/portforwards — the ports forwarded, oldest first. Local mode only (405 otherwise). */
  portForwards(): Promise<PortForward[]>
  /**
   * POST /api/portforwards — `kubectl port-forward` as the user, on their
   * machine: `localPort`, or with none the pod's own port number when free
   * (and not privileged), else any. Resolves once it listens; 403 without
   * `create` on `pods/portforward`, 409 when `localPort` is in use.
   */
  startPortForward(target: PortForwardTarget, localPort?: number): Promise<PortForward>
  /**
   * POST /api/portforwards/{id}/reconnect — has one that is reconnecting or
   * failed try again now, on its port. Resolves before it has.
   */
  reconnectPortForward(id: string): Promise<PortForward>
  /** DELETE /api/portforwards/{id} — ends it and frees its port. */
  stopPortForward(id: string): Promise<void>
  /**
   * Streams changes to what a list returned, from its resourceVersions, over
   * the backend's `/api/watch` WebSocket, as the user. Returns a function that
   * stops it; after `onError`, it has stopped on its own.
   */
  watch(target: WatchTarget, handlers: WatchHandlers): () => void
  /**
   * Streams a container's log lines as it writes them, from `sinceTime` (RFC
   * 3339; second precision on the wire, so lines of that second come again),
   * over the same WebSocket, as the user. Returns a function that stops it.
   */
  followLogs(ref: ObjectRef, container: string, sinceTime: string, handlers: LogStreamHandlers): () => void
  /**
   * POST /api/auth/logout — ends the user's session. Only a backend that signs
   * users in (oidc mode) has one; without it there is nothing to sign out of.
   */
  signOut?(): Promise<void>
}

/**
 * Whether objects of `t` come by their metadata and their row's cells alone
 * (the backend's `metadataOnly`): Secrets, unless one object is asked for
 * whole (`WHOLE`, which only code can set; a list never is). So a Secret's
 * values reach the browser only for its YAML tab and an edit, and no list,
 * table, widget or template has them to show. Both backends answer by this.
 */
export function metadataOnly(t: { group: string; resource: string; [WHOLE]?: true }): boolean {
  return t.group === "" && t.resource === "secrets" && t[WHOLE] !== true
}

/**
 * `metadataOnly` for a list, which is never whole, whatever it carries: a
 * Secret's always, any other's when the list asks (`ListQuery.metadataOnly`).
 */
export function listMetadataOnly(q: ListQuery): boolean {
  return metadataOnly({ group: q.group, resource: q.resource }) || q.metadataOnly === true
}

let backend: Backend | undefined

/** Plugs in the backend every call goes to. Called once, before the app renders. */
export function setBackend(b: Backend) {
  backend = b
}

function current(): Backend {
  if (!backend) throw new Error("no backend: call setBackend before rendering the app")
  return backend
}

/** Whether the user signed in to the backend, and can sign out of it. */
export function canSignOut(): boolean {
  return current().signOut !== undefined
}

export const api: Backend = {
  whoami: () => current().whoami(),
  login: (cluster) => current().login(cluster),
  discovery: (cluster) => current().discovery(cluster),
  clusterCandidates: () => current().clusterCandidates(),
  license: () => current().license(),
  updates: () => current().updates(),
  checkUpdates: () => current().checkUpdates(),
  installUpdate: () => current().installUpdate(),
  discoverMetrics: (cluster) => current().discoverMetrics(cluster),
  sealingControllers: (cluster) => current().sealingControllers(cluster),
  queryRange: (cluster, q) => current().queryRange(cluster, q),
  list: (q) => current().list(q),
  get: (ref) => current().get(ref),
  create: (cluster, obj) => current().create(cluster, obj),
  update: (cluster, obj) => current().update(cluster, obj),
  apply: (cluster, obj) => current().apply(cluster, obj),
  patch: (ref, patch) => current().patch(ref, patch),
  patchStatus: (ref, status) => current().patchStatus(ref, status),
  remove: (ref) => current().remove(ref),
  logs: (ref, container, previous) => current().logs(ref, container, previous),
  exec: (ref, container, command) => current().exec(ref, container, command),
  licenses: () => current().licenses(),
  portForwards: () => current().portForwards(),
  startPortForward: (target, localPort) => current().startPortForward(target, localPort),
  reconnectPortForward: (id) => current().reconnectPortForward(id),
  stopPortForward: (id) => current().stopPortForward(id),
  watch: (target, handlers) => current().watch(target, handlers),
  followLogs: (ref, container, sinceTime, handlers) => current().followLogs(ref, container, sinceTime, handlers),
  signOut: () => current().signOut?.() ?? Promise.resolve(),
}
