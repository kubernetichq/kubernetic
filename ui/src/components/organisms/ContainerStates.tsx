import { useResource } from "@/api/hooks"
import type { K8sObject, ObjectRef } from "@/api/types"
import { ReadyBox } from "@/components/atoms/RatioBoxes"
import { Skeleton } from "@/components/ui/skeleton"
import { isPartial } from "@/lib/k8s"
import { toneOf } from "@/lib/ratio"
import { intentOf } from "@/lib/status"

interface ContainerStatus {
  name: string
  ready?: boolean
  restartCount?: number
  state?: { running?: object; waiting?: { reason?: string }; terminated?: { reason?: string } }
}

function stateOf(c: ContainerStatus): string {
  if (c.state?.waiting) return c.state.waiting.reason ?? "Waiting"
  if (c.state?.terminated) return c.state.terminated.reason ?? "Terminated"
  return c.ready ? "Running" : "NotReady"
}

/** The containers a pod's Ready counts: its own, and its sidecars (init containers that keep running). */
function counted(pod: K8sObject): ContainerStatus[] {
  const sidecars = new Set((pod.spec?.initContainers ?? []).filter((c: { restartPolicy?: string }) => c.restartPolicy === "Always").map((c: { name: string }) => c.name))
  return [...(pod.status?.initContainerStatuses ?? []).filter((c: ContainerStatus) => sidecars.has(c.name)), ...(pod.status?.containerStatuses ?? [])]
}

/**
 * Each container of a pod and what it is doing. Of a row that is only its
 * metadata, the pod is asked for whole: render it only while it is looked at
 * (a tooltip), never for each row.
 */
export function ContainerStates({ pod, podRef }: { pod: K8sObject; podRef: ObjectRef }) {
  const partial = isPartial(pod)
  const asked = useResource(partial ? podRef : null)
  if (partial && asked.isPending) return <Skeleton className="h-3 w-32" />
  const whole = partial ? asked.data : pod
  return (
    // A line each, the states in a column: only a name with no room left wraps.
    <span className="grid grid-cols-[auto_auto_auto] items-center gap-x-2 gap-y-1">
      {(whole ? counted(whole) : []).map((c) => {
        const state = stateOf(c)
        return (
          <span key={c.name} className="contents">
            {/* As its box in the row reads. */}
            <ReadyBox ready={!!c.ready} tone={state === "NotReady" ? "warning" : toneOf(intentOf(state), 0)} />
            <span className="font-mono wrap-anywhere">{c.name}</span>
            <span className="whitespace-nowrap text-muted-foreground">
              {state}
              {!!c.restartCount && `, ${c.restartCount} restart${c.restartCount === 1 ? "" : "s"}`}
            </span>
          </span>
        )
      })}
    </span>
  )
}
