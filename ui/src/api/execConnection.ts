import { useSyncExternalStore } from "react"
import { api } from "./client"
import type { ExecSession, ObjectRef } from "./types"

export type ExecStatus =
  | { status: "connecting" }
  | { status: "open" }
  | { status: "exited"; code: number }
  | { status: "error"; error: unknown }

/** Output kept for views that attach later; older output is dropped a line at a time. */
const MAX_BUFFER = 256 * 1024

/**
 * A shell in a container that outlives the view showing it. It keeps what it
 * printed, so a view attaching later replays it before following. Nothing
 * ends it but `close` or the process.
 */
export class ExecConnection implements ExecSession {
  readonly ref: ObjectRef
  readonly container: string
  state: ExecStatus = { status: "connecting" }
  private session?: ExecSession
  private closed = false
  private buffer = ""
  private size?: [number, number]
  private dataListeners = new Set<(d: string) => void>()
  private exitListeners = new Set<(code: number) => void>()
  private stateListeners = new Set<() => void>()

  constructor(ref: ObjectRef, container: string, command: string[]) {
    this.ref = ref
    this.container = container
    api.exec(ref, container, command).then(
      (s) => {
        if (this.closed) return s.close()
        this.session = s
        s.onData((d) => this.output(d))
        s.onExit((code) => this.setState({ status: "exited", code }))
        if (this.size) s.resize(...this.size)
        this.setState({ status: "open" })
      },
      (error) => !this.closed && this.setState({ status: "error", error }),
    )
  }

  write(data: string) {
    if (this.state.status === "open") this.session?.write(data)
  }

  resize(cols: number, rows: number) {
    this.size = [cols, rows]
    this.session?.resize(cols, rows)
  }

  close() {
    this.closed = true
    this.session?.close()
    this.dataListeners.clear()
    this.exitListeners.clear()
  }

  /** Replays everything kept so far, then follows. */
  onData(listener: (d: string) => void) {
    if (this.buffer) listener(this.buffer)
    this.dataListeners.add(listener)
    return () => void this.dataListeners.delete(listener)
  }

  onExit(listener: (code: number) => void) {
    this.exitListeners.add(listener)
    return () => void this.exitListeners.delete(listener)
  }

  subscribe = (listener: () => void) => {
    this.stateListeners.add(listener)
    return () => void this.stateListeners.delete(listener)
  }

  private output(d: string) {
    this.buffer += d
    if (this.buffer.length > MAX_BUFFER) {
      const cut = this.buffer.indexOf("\n", this.buffer.length - MAX_BUFFER)
      this.buffer = this.buffer.slice(cut < 0 ? this.buffer.length - MAX_BUFFER : cut + 1)
    }
    this.dataListeners.forEach((l) => l(d))
  }

  private setState(s: ExecStatus) {
    this.state = s
    if (s.status === "exited") this.exitListeners.forEach((l) => l(s.code))
    this.stateListeners.forEach((l) => l())
  }
}

/** The connection's state, re-rendering as it connects, exits or fails. */
export function useExecStatus(conn: ExecConnection): ExecStatus {
  return useSyncExternalStore(conn.subscribe, () => conn.state)
}
