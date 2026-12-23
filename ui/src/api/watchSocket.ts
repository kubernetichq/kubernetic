// Streams over the backend's `/api/watch` WebSocket (see
// backend/internal/adapters/http/watch.go): watches, and followed logs. One
// socket carries every stream of the tab, since a browser opens only a
// handful of HTTP/1.1 connections per host: it opens with the first stream
// and closes a little after the last.

import { listMetadataOnly, metadataOnly } from "./client"
import { ApiError, type ClusterObject, type LogStreamHandlers, type ObjectRef, type WatchEvent, type WatchHandlers, type WatchTarget } from "./types"

/** How long the socket stays open with no streams, so navigating between pages reuses it. */
const IDLE_CLOSE_MS = 10_000

/** What the backend closes the socket with once its config was reloaded: `closeReloaded` in watch.go, which says why it isn't 1012. */
const RELOADED = 4012

type ServerMessage =
  | { type: "event"; id: string; event: WatchEvent["type"]; cluster: string; resourceVersion?: string; object?: ClusterObject }
  | { type: "lines"; id: string; lines: string[] }
  | { type: "end"; id: string }
  | { type: "error"; id: string; status: number; reason: string; message: string }

interface Stream {
  onMessage(m: ServerMessage): void
  /** The stream is over: it failed, or the connection closed under it. */
  onError(err: ApiError): void
}

let ws: WebSocket | undefined
let nextId = 0
let idleTimer: ReturnType<typeof setTimeout> | undefined
const streams = new Map<string, Stream>()
/** Sent once the socket opens. */
const outbox: string[] = []

function send(m: object) {
  const raw = JSON.stringify(m)
  if (ws?.readyState === WebSocket.OPEN) ws.send(raw)
  else outbox.push(raw)
}

function connect(): WebSocket {
  const url = new URL("/api/watch", location.href)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  const socket = new WebSocket(url)
  socket.onopen = () => outbox.splice(0).forEach((m) => socket.send(m))
  socket.onmessage = (ev) => {
    const m = JSON.parse(ev.data as string) as ServerMessage
    const s = streams.get(m.id)
    if (!s) return
    // The server ends the stream after either.
    if (m.type === "error" || m.type === "end") streams.delete(m.id)
    if (m.type === "error") s.onError(new ApiError(m.status, m.reason, m.message))
    else s.onMessage(m)
  }
  socket.onclose = (ev) => {
    if (ws !== socket) return
    ws = undefined
    outbox.length = 0
    // Every stream on it is over; their owners fall back and start again.
    const lost = [...streams.values()]
    streams.clear()
    // RELOADED: the portal's config was reloaded, and the
    // backend that answers now is another. List again and watch there at
    // once, as after a 410, rather than polling before trying again.
    const err =
      ev.code === RELOADED
        ? new ApiError(410, "Expired", "the portal's config was reloaded")
        : new ApiError(503, "ServiceUnavailable", "the connection to the portal's backend closed")
    lost.forEach((s) => s.onError(err))
  }
  return socket
}

/** Opens a stream with `request`; returns a function that stops it. */
function open(request: object, stream: Stream): () => void {
  clearTimeout(idleTimer)
  ws ??= connect()
  const id = String(++nextId)
  streams.set(id, stream)
  send({ ...request, id })
  return () => {
    if (!streams.delete(id)) return
    send({ type: "unwatch", id })
    if (streams.size === 0) {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(() => {
        if (streams.size || !ws) return
        const socket = ws
        ws = undefined
        outbox.length = 0
        socket.close()
      }, IDLE_CLOSE_MS)
    }
  }
}

export function watchOverSocket(target: WatchTarget, h: WatchHandlers): () => void {
  // A list (no name) is never whole, whatever it carries.
  const partial = target.name ? metadataOnly(target) : listMetadataOnly(target)
  return open(
    { type: "watch", ...target, metadataOnly: partial || undefined },
    {
      onMessage: (m) => m.type === "event" && h.onEvent({ type: m.event, cluster: m.cluster, resourceVersion: m.resourceVersion, object: m.object }),
      // A watch runs until stopped: its ending is a failure.
      onError: h.onError,
    },
  )
}

export function followLogsOverSocket(ref: ObjectRef, container: string, sinceTime: string, h: LogStreamHandlers): () => void {
  return open(
    { type: "logs", cluster: ref.cluster, namespace: ref.namespace, name: ref.name, container, sinceTime },
    {
      onMessage: (m) => {
        if (m.type === "lines") h.onLines(m.lines)
        else if (m.type === "end") h.onEnd()
      },
      onError: h.onError,
    },
  )
}
