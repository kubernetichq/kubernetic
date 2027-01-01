import type { ReactNode } from "react"
import type { Intent } from "@/api/idp"
import { useResource, useResourceList } from "@/api/hooks"
import type { K8sObject, ObjectRef } from "@/api/types"
import { CopyButton } from "@/components/atoms/CopyButton"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { Skeleton } from "@/components/ui/skeleton"
import { isPartial } from "@/lib/k8s"
import { intentOf } from "@/lib/status"
import { hasReason, reasonAt, warningAbout } from "@/lib/statusReason"

/**
 * An object's status, and on hover why it is that, in the object's words,
 * unless it is well. Of a row that is only its metadata the object is asked
 * for whole, while the tooltip is open; so are its namespace's events, where
 * it gives no reason itself and isn't held on purpose.
 */
export function ObjectStatus({ value, label = value, intents, obj, objRef, path = "$status" }: { value: string; /** What the badge says, where that isn't the value: a True's `Ready`. */ label?: string; intents?: Record<string, Intent>; obj: K8sObject; /** To ask for it by: with none, only what `obj` holds is said. */ objRef?: ObjectRef; /** Where the value is read. */ path?: string }) {
  const intent = intentOf(value, intents)
  const badge = (why?: ReactNode) => <StatusBadge value={label} intent={intent} why={why} />
  if (intent === "good" || intent === "info" || !hasReason(path)) return badge()
  // What is wrong, or on its way: its events may say why. A word of no such meaning (a Service's type) needs no reason.
  const events = (intent === "warning" || intent === "critical") && !HELD.has(value)
  if (isPartial(obj)) return badge(objRef && <AskedReason objRef={objRef} path={path} events={events} />)
  const reason = reasonAt(obj, path)
  if (reason) return badge(<Reason text={reason} />)
  return badge(events && objRef && <EventReason obj={obj} objRef={objRef} />)
}

/** Stopped on purpose, which no warning explains. */
const HELD = new Set(["Suspended", "Paused", "ScaledDown"])

const NONE = <span className="text-muted-foreground">It gives no reason</span>

function Reason({ text }: { text: string }) {
  return (
    <span className="flex items-start gap-2">
      <span className="line-clamp-12 min-w-0 whitespace-pre-line wrap-anywhere">{text}</span>
      <CopyButton text={text} />
    </span>
  )
}

function AskedReason({ objRef, path, events }: { objRef: ObjectRef; path: string; events: boolean }) {
  const obj = useResource(objRef)
  if (obj.isPending) return <Skeleton className="h-3 w-48" />
  if (!obj.data) return <span className="text-muted-foreground">{obj.error?.message}</span>
  const reason = reasonAt(obj.data, path)
  if (reason) return <Reason text={reason} />
  return events ? <EventReason obj={obj.data} objRef={objRef} /> : NONE
}

/** The last warning about it, from the list its Events tab shows. */
function EventReason({ obj, objRef }: { obj: K8sObject; objRef: ObjectRef }) {
  const events = useResourceList({ cluster: objRef.cluster, group: "", version: "v1", resource: "events", namespace: obj.metadata.namespace ?? "default" })
  if (events.isPending) return <Skeleton className="h-3 w-48" />
  const warning = warningAbout(obj, events.data?.items ?? [])
  return warning ? <Reason text={warning} /> : NONE
}
