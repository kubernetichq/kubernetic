// The real backend: the Go server in `backend/`, same origin (or proxied by
// Vite in `pnpm dev`). Its OpenAPI docs are at /docs.

import { listMetadataOnly, metadataOnly, type Backend } from "./client"
import { ApiError, type ExecSession, type License, type ObjectRef, type TypeRef } from "./types"
import { followLogsOverSocket, watchOverSocket } from "./watchSocket"

/** The backend's configuration, needed before the app renders. */
export interface BackendConfig {
  /** Where the IDP's own resources are, named as a cluster: the hub, or in kubeconfig mode the local store. */
  hub: string
  /** The cluster to start from: the hub, or in kubeconfig mode the kubeconfig's current context. */
  defaultCluster: string
  /** The folder of the local store; empty in oidc mode. */
  store: string
  /** The portal's version, as built. */
  version?: string
  /**
   * The mode. `kubeconfig` is local: whoever runs the IDP on their machine,
   * its objects in a local store, every kubeconfig context a cluster. `oidc`
   * is in the hub cluster: signed in with the IdP, with a session on the server.
   */
  auth: "kubeconfig" | "oidc"
  /** What a View's actions may create, in the namespace of the object they run on. */
  createKinds: { group: string; kind: string }[]
}

export function fetchConfig(): Promise<BackendConfig> {
  return request("GET", "/api/config")
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (err) {
    throw new ApiError(503, "ServiceUnavailable", `the portal's backend is unreachable: ${(err as Error).message}`)
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : undefined
  } catch {
    data = undefined
  }
  if (!res.ok) {
    const e = (data ?? {}) as { reason?: string; message?: string; cluster?: string }
    // No session on the IDP (oidc mode): sign in, and come back here. A
    // cluster's own 401 (`Unauthorized`) is an error to show instead.
    if (res.status === 401 && e.reason === "Unauthenticated") return signIn()
    throw new ApiError(res.status, e.reason ?? res.statusText, e.message ?? (text || res.statusText), e.cluster)
  }
  return data as T
}

/** Leaves for the IdP's sign-in, to come back to this page; never settles. */
function signIn(): Promise<never> {
  window.location.assign(`/api/auth/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`)
  return new Promise(() => {})
}

/** POST /api/auth/logout — ends the session on the server (oidc mode). */
export function signOut(): Promise<void> {
  return request("POST", "/api/auth/logout")
}

const seg = encodeURIComponent

function typePath(t: TypeRef): string {
  return `/api/clusters/${seg(t.cluster)}/resources/${seg(t.group || "core")}/${seg(t.version)}/${seg(t.resource)}`
}

function query(params: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    for (const x of Array.isArray(v) ? v : [v]) if (x) q.append(k, x)
  }
  const s = q.toString()
  return s ? `?${s}` : ""
}

function objectPath(ref: ObjectRef, sub = "", params: Record<string, string | undefined> = {}): string {
  return `${typePath(ref)}/${seg(ref.name)}${sub}${query({ namespace: ref.namespace, ...params })}`
}

export const httpBackend: Backend = {
  whoami: () => request("GET", "/api/whoami"),
  login: (cluster) => request("POST", `/api/clusters/${seg(cluster)}/login`),
  discovery: (cluster) => request("GET", `/api/clusters/${seg(cluster)}/discovery`),
  clusterCandidates: () => request("GET", "/api/setup/clusters"),
  license: () =>
    request<License>("GET", "/api/license").catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 404) return null
      throw err
    }),
  updates: () => request("GET", "/api/updates"),
  checkUpdates: () => request("POST", "/api/updates/check"),
  installUpdate: () => request("POST", "/api/updates/install"),
  discoverMetrics: (cluster) => request("GET", `/api/clusters/${seg(cluster)}/metrics/discovery`),
  sealingControllers: (cluster) => request("GET", `/api/clusters/${seg(cluster)}/sealing/controllers`),
  queryRange: (cluster, q) =>
    request("GET", `/api/clusters/${seg(cluster)}/metrics/query_range${query({ source: q.source, query: q.query, start: String(q.start), end: String(q.end), step: String(q.step) })}`),
  list: (q) => request("GET", `${typePath(q)}${query({ namespace: q.namespace, labelSelector: q.labelSelector, name: q.named, metadataOnly: listMetadataOnly(q) ? "true" : undefined })}`),
  get: (ref) => request("GET", objectPath(ref, "", { metadataOnly: metadataOnly(ref) ? "true" : undefined })),
  create: (cluster, obj) => request("POST", `/api/clusters/${seg(cluster)}/objects`, obj),
  update: (cluster, obj) => request("PUT", `/api/clusters/${seg(cluster)}/objects`, obj),
  apply: (cluster, obj) => request("PATCH", `/api/clusters/${seg(cluster)}/objects`, obj),
  patch: (ref, patch) => request("PATCH", objectPath(ref), patch),
  patchStatus: (ref, status) => request("PATCH", objectPath(ref, "", { subresource: "status" }), { status }),
  remove: (ref) => request("DELETE", objectPath(ref)),
  logs: (ref, container, previous) => request("GET", objectPath(ref, "/log", { container, ...(previous ? { previous: "true" } : {}) })),
  exec: (ref, container, command) => openExec(ref, container, command),
  licenses: () => request("GET", "/api/licenses"),
  portForwards: () => request("GET", "/api/portforwards"),
  startPortForward: (target, localPort) => request("POST", "/api/portforwards", { ...target, localPort }),
  reconnectPortForward: (id) => request("POST", `/api/portforwards/${seg(id)}/reconnect`),
  stopPortForward: (id) => request("DELETE", `/api/portforwards/${seg(id)}`),
  watch: watchOverSocket,
  followLogs: followLogsOverSocket,
}

type ExecMessage =
  | { type: "open" }
  | { type: "exit"; code: number }
  | { type: "error"; status: number; reason: string; message: string }

/**
 * A shell over the backend's exec WebSocket: the process's output arrives as
 * binary messages, everything else as JSON (see backend/internal/adapters/http/exec.go).
 */
function openExec(ref: ObjectRef, container: string, command: string[]): Promise<ExecSession> {
  const url = new URL(`/api/clusters/${seg(ref.cluster)}/pods/${seg(ref.namespace ?? "default")}/${seg(ref.name)}/exec${query({ container, command })}`, location.href)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  const ws = new WebSocket(url)
  ws.binaryType = "arraybuffer"
  const decoder = new TextDecoder()
  const dataListeners = new Set<(d: string) => void>()
  const exitListeners = new Set<(code: number) => void>()
  const pending: string[] = []
  let exited = false

  const emit = (d: string) => {
    if (!d) return
    if (dataListeners.size) dataListeners.forEach((l) => l(d))
    else pending.push(d)
  }
  const exit = (code: number) => {
    if (exited) return
    exited = true
    exitListeners.forEach((l) => l(code))
  }
  const send = (m: object) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m))

  const session: ExecSession = {
    write: (data) => send({ type: "stdin", data }),
    resize: (cols, rows) => send({ type: "resize", cols, rows }),
    close: () => ws.close(),
    onData: (l) => {
      dataListeners.add(l)
      pending.splice(0).forEach((d) => l(d))
      return () => void dataListeners.delete(l)
    },
    onExit: (l) => {
      exitListeners.add(l)
      return () => void exitListeners.delete(l)
    },
  }

  return new Promise((resolve, reject) => {
    let opened = false
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) return emit(decoder.decode(ev.data, { stream: true }))
      const m = JSON.parse(ev.data as string) as ExecMessage
      if (m.type === "open") {
        opened = true
        resolve(session)
      } else if (m.type === "exit") {
        exit(m.code)
      } else if (m.type === "error") {
        if (!opened) return reject(new ApiError(m.status, m.reason, m.message))
        emit(`\r\n${m.message}\r\n`)
        exit(1)
      }
    }
    ws.onclose = () => {
      if (!opened) reject(new ApiError(503, "ServiceUnavailable", "the exec connection closed before the process started"))
      else exit(0)
    }
  })
}
