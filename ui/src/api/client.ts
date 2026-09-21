// The API layer. Every call maps 1:1 to an endpoint of the IDP backend, which
// proxies the Kubernetes API of every registered cluster. For now it is
// served by an in-memory fake; swapping in `fetch` changes nothing above here.

import { fakeServer } from "./fake/server"
import type { K8sObject, ListQuery, ObjectRef } from "./types"

export const api = {
  /** GET /api/whoami — the caller and their effective AccessPolicies. */
  whoami: () => fakeServer.whoami(),
  /** GET /api/clusters/{cluster}/discovery */
  discovery: (cluster: string) => fakeServer.discovery(cluster),
  /** GET /api/clusters/{cluster|glob}/{group}/{version}/{resource}?namespace=&labelSelector= */
  list: (q: ListQuery) => fakeServer.list(q),
  /** GET /api/clusters/{cluster}/{group}/{version}/{resource}/{namespace}/{name} */
  get: (ref: ObjectRef) => fakeServer.get(ref),
  /** POST /api/clusters/{cluster}/objects */
  create: (cluster: string, obj: K8sObject) => fakeServer.create(cluster, obj),
  /** PUT …/{name} */
  update: (cluster: string, obj: K8sObject) => fakeServer.update(cluster, obj),
  /**
   * PATCH …/{name}?fieldManager=kubernetic-idp (application/apply-patch+yaml):
   * server-side apply. Creates the object if missing; otherwise merges the
   * fields it sets and leaves the rest alone. How ResourceForms save edits.
   */
  apply: (cluster: string, obj: K8sObject) => fakeServer.apply(cluster, obj),
  /** PATCH …/{name} (application/merge-patch+json) */
  patch: (ref: ObjectRef, patch: Record<string, unknown>) => fakeServer.patch(ref, patch),
  /** DELETE …/{name} */
  remove: (ref: ObjectRef) => fakeServer.remove(ref),
  /** GET …/pods/{namespace}/{name}/log?container= */
  logs: (ref: ObjectRef, container: string) => fakeServer.logs(ref, container),
}
