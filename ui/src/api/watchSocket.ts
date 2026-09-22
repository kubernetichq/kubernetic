// Watches over the backend's `/api/watch` WebSocket (see
// backend/internal/adapters/http/watch.go). One socket carries every watch of
// the tab, since a browser opens only a handful of HTTP/1.1 connections per
// host: it opens with the first watch and closes a little after the last.

import { ApiError, type ClusterObject, type WatchEvent, type WatchHandlers, type WatchTarget } from "./types"

/** How long the socket stays open with no watches, so navigating between pages reuses it. */
const IDLE_CLOSE_MS = 10_000

type ServerMessage =
  | { type: "event"; id: string; event: WatchEvent["type"]; cluster: string; resourceVersion?: string; object?: ClusterObject }
  | { type: "error"; id: string; status: number; reason: string; message: string }

let ws: WebSocket | undefined
let nextId = 0
let idleTimer: ReturnType<typeof setTimeout> | undefined
const watches = new Map<string, WatchHandlers>()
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
    const h = watches.get(m.id)
    if (!h) return
    if (m.type === "event") {
      h.onEvent({ type: m.event, cluster: m.cluster, resourceVersion: m.resourceVersion, object: m.object })
    } else {
      watches.delete(m.id)
      h.onError(new ApiError(m.status, m.reason, m.message))
    }
  }
  socket.onclose = () => {
    if (ws !== socket) return
    ws = undefined
    outbox.length = 0
    // Every watch on it is over; their owners fall back and start again.
    const lost = [...watches.values()]
    watches.clear()
    lost.forEach((h) => h.onError(new ApiError(503, "ServiceUnavailable", "the watch connection to the IDP backend closed")))
  }
  return socket
}

export function watchOverSocket(target: WatchTarget, handlers: WatchHandlers): () => void {
  clearTimeout(idleTimer)
  ws ??= connect()
  const id = String(++nextId)
  watches.set(id, handlers)
  send({ type: "watch", id, ...target })
  return () => {
    if (!watches.delete(id)) return
    send({ type: "unwatch", id })
    if (watches.size === 0) {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(() => {
        if (watches.size || !ws) return
        const socket = ws
        ws = undefined
        outbox.length = 0
        socket.close()
      }, IDLE_CLOSE_MS)
    }
  }
}
