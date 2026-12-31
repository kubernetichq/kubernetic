import type { ClusterObject, PortForward, PortForwardTarget } from "@/api/types"
import { parseApiVersion, selectorToString } from "@/lib/k8s"

/** A port an object offers to forward to: a Service's, or a container's. */
export interface ForwardablePort {
  /** What the backend takes: the port's name, else its number. */
  port: string
  number: number
  name?: string
  /** The container it is on, for a pod's or a workload's. */
  container?: string
}

/** What an object's ports are forwarded to, and the ports it declares. */
export interface Forwardable {
  target: Omit<PortForwardTarget, "port">
  ports: ForwardablePort[]
}

interface PortSpec {
  name?: string
  port?: number
  containerPort?: number
  protocol?: string
}

const tcp = (p: PortSpec) => !p.protocol || p.protocol === "TCP"

function containerPorts(containers: { name: string; ports?: PortSpec[] }[] | undefined): ForwardablePort[] {
  return (containers ?? []).flatMap((c) =>
    (c.ports ?? []).filter(tcp).map((p) => ({ port: p.name || String(p.containerPort), number: p.containerPort ?? 0, name: p.name, container: c.name })),
  )
}

/**
 * Whether and how `obj`'s ports are forwarded, as `kubectl port-forward`
 * takes it, read from its shape rather than its kind: a Service with a
 * selector (its ports), a pod (its containers'), or anything with a label
 * selector and a pod template, as a workload has (one of its pods, the
 * template's ports). Null for anything else.
 */
export function forwardableOf(obj: ClusterObject): Forwardable | null {
  const { group } = parseApiVersion(obj.apiVersion)
  const base = { cluster: obj.$cluster, namespace: obj.metadata.namespace ?? "" }
  if (!base.namespace) return null
  if (group === "" && obj.kind === "Service") {
    if (!Object.keys(obj.spec?.selector ?? {}).length) return null
    const ports: ForwardablePort[] = (obj.spec?.ports ?? []).filter(tcp).map((p: PortSpec) => ({ port: p.name || String(p.port), number: p.port ?? 0, name: p.name }))
    return { target: { ...base, service: obj.metadata.name }, ports }
  }
  if (group === "" && obj.kind === "Pod") return { target: { ...base, pod: obj.metadata.name }, ports: containerPorts(obj.spec?.containers) }
  const selector = selectorToString(obj.spec?.selector?.matchLabels)
  if (selector && obj.spec?.template?.spec?.containers) {
    return { target: { ...base, selector, object: `${obj.kind.toLowerCase()}/${obj.metadata.name}` }, ports: containerPorts(obj.spec.template.spec.containers) }
  }
  return null
}

/** The forward of `target`'s `port` already running, if any. */
export function forwardOf(forwards: PortForward[] | undefined, target: Omit<PortForwardTarget, "port">, port: string): PortForward | undefined {
  return forwards?.find(
    (f) =>
      f.target.cluster === target.cluster &&
      f.target.namespace === target.namespace &&
      (f.target.pod ?? "") === (target.pod ?? "") &&
      (f.target.service ?? "") === (target.service ?? "") &&
      (f.target.selector ?? "") === (target.selector ?? "") &&
      f.target.port === port,
  )
}

/** Whether a forward has lost its pod, so that nothing answers on its port. */
export const isDown = (f: PortForward) => f.phase === "Reconnecting" || f.phase === "Failed"

/** Where a forward is opened in the browser: https for a port that says so. */
export function forwardUrl(f: PortForward): string {
  const secure = /https|tls/i.test(f.target.port) || [443, 8443].includes(f.podPort)
  return `${secure ? "https" : "http"}://localhost:${f.localPort}`
}

/** `localhost:8080`, as the forward is shown. */
export const forwardAddress = (f: PortForward) => `localhost:${f.localPort}`
