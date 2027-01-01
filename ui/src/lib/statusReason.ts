import type { K8sObject } from "@/api/types"
import { displayStatus } from "./k8s"
import { getPath } from "./path"
import { intentOf } from "./status"

interface Condition {
  type: string
  status: string
  reason?: string
  message?: string
}

interface Terminated {
  reason?: string
  message?: string
  exitCode?: number
}

interface ContainerStatus {
  name: string
  state?: { waiting?: { reason?: string; message?: string }; terminated?: Terminated }
  lastState?: { terminated?: Terminated }
}

/** Conditions that are well when True, those that say most first. */
const SHOULD_HOLD = ["Ready", "Available", "Synced", "Healthy", "Succeeded", "Accepted", "Progressing"]

/** Conditions that say something is wrong when True. */
const TROUBLE = /(Failed|Failure|Degraded|Error|Stalled)$/

const exit = (t: Terminated) => `${t.reason ?? "Terminated"}${t.exitCode === undefined ? "" : ` (exit code ${t.exitCode})`}`

/** What each container that isn't running says of it, by name; those that say nothing (one being created) are left out. */
function containerReasons(obj: K8sObject): string[] {
  const all: ContainerStatus[] = [...(obj.status?.initContainerStatuses ?? []), ...(obj.status?.containerStatuses ?? [])]
  return all.flatMap((c) => {
    const { waiting, terminated } = c.state ?? {}
    const last = c.lastState?.terminated
    const said = waiting
      ? [waiting.message, last && `Last ended: ${exit(last)}`]
      : terminated && terminated.exitCode !== 0
        ? [exit(terminated), terminated.message]
        : []
    const text = said.filter(Boolean).join("\n")
    return text ? [`${c.name}: ${text}`] : []
  })
}

/**
 * Why an object's status is what it is, in its own words: what its containers
 * or the condition behind it say. Found by the shape every object shares, not
 * by type. Undefined where it gives no reason.
 */
export function statusReason(obj: K8sObject): string | undefined {
  const { metadata, status } = obj
  if (metadata?.deletionTimestamp) {
    const finalizers = metadata.finalizers as string[] | undefined
    return finalizers?.length ? `Waits for its finalizers: ${finalizers.join(", ")}` : undefined
  }
  const conditions = ((Array.isArray(status?.conditions) ? status.conditions : []) as Condition[]).filter((c) => c.message)
  if (obj.kind === "Pod") {
    const containers = containerReasons(obj)
    if (containers.length) return containers.join("\n")
    return conditions.find((c) => c.type === "PodScheduled" && c.status !== "True")?.message ?? status?.message
  }
  // A cordoned node, which its conditions don't say.
  if (obj.spec?.unschedulable === true) return "Cordoned: no new pods are scheduled on it"
  const word = displayStatus(obj)
  if (intentOf(word) === "good") return undefined
  const named = conditions.find((c) => c.reason === word) ?? conditions.find((c) => c.type === word && c.status === "True")
  if (named) return named.message
  // Held on purpose: what fails beside it isn't why.
  if (word === "Suspended" || word === "Paused") return undefined
  const trouble = conditions.find((c) => TROUBLE.test(c.type) && c.status === "True")
  if (trouble) return trouble.message
  for (const type of SHOULD_HOLD) {
    const c = conditions.find((x) => x.type === type && x.status !== "True")
    if (c) return c.message
  }
  // An Event's own message is beside its type.
  const said = status?.message ?? status?.health?.message ?? status?.phaseReason ?? (obj as { message?: unknown }).message
  return typeof said === "string" && said ? said : undefined
}

/** Of `events`, the last warning about `obj`: why it isn't well, where only its events say (a volume that won't mount). */
export function warningAbout(obj: K8sObject, events: K8sObject[]): string | undefined {
  const at = (e: K8sObject) => String(e.lastTimestamp ?? e.eventTime ?? e.metadata.creationTimestamp ?? "")
  const last = events
    .filter((e) => e.type === "Warning" && e.involvedObject?.kind === obj.kind && e.involvedObject.name === obj.metadata.name)
    // One of another object of its name: one before it, or of another group.
    .filter((e) => !e.involvedObject.uid || !obj.metadata.uid || e.involvedObject.uid === obj.metadata.uid)
    .reduce<K8sObject | undefined>((a, b) => (a && at(a) >= at(b) ? a : b), undefined)
  return last && [last.reason, last.message].filter(Boolean).join(": ")
}

/** The path of the message beside a status read at `path`: a condition's (`status.conditions[type=Ready].status`), Argo CD's health's. */
const beside = (path: string) => /^(.+)\.(?:status|phase|state|reason)$/.exec(path)?.[1]

/** Whether what is at `path` is the object's status, or a part of it that may say why: not any word drawn as a badge (a severity). */
export function hasReason(path: string | undefined): path is string {
  return !!path && (path === "$status" || path === "$cells.Status" || path === '$cells["Status"]' || (path.startsWith("status.") && !!beside(path)))
}

/** Why the status at `path` is what it is. */
export function reasonAt(obj: K8sObject, path: string): string | undefined {
  const parent = path.startsWith("$") ? undefined : beside(path)
  if (!parent) return statusReason(obj)
  const message = getPath(obj, `${parent}.message`)
  if (typeof message === "string" && message) return message
  // `status.phase` is the whole object's.
  return parent === "status" ? statusReason(obj) : undefined
}
