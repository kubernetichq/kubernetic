import { SquareTerminal } from "lucide-react"
import { Fragment } from "react"
import { useAccess } from "@/api/hooks"
import type { ClusterObject } from "@/api/types"
import { useTerminals } from "@/app/terminals"
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import { can } from "@/lib/access"
import { containersOf, podRef, waitingOf, type PodGroup, type PodSets } from "./usePodSets"

/** Bash where the image has it, else sh; as `kubectl exec -it … -- sh` users type by hand. */
export const SHELL = ["/bin/sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"]

/** Where exec is checked: `create` on `pods/exec`, the RBAC Kubernetes itself enforces. */
export const execTarget = (cluster: string, namespace: string | undefined) => ({ cluster, group: "", resource: "pods/exec", namespace, namespaced: true })

const isRunning = (pod: ClusterObject, container: string) => !!pod.status?.containerStatuses?.find((c: { name: string }) => c.name === container)?.state?.running

/** What `kubectl exec` picks without `-c`: the annotated default, else the first. */
const defaultContainer = (pod: ClusterObject): string | undefined => {
  const named = pod.metadata.annotations?.["kubectl.kubernetes.io/default-container"]
  const containers = containersOf(pod)
  return named && containers.includes(named) ? named : containers[0]
}

/** Why a container can't be attached to, or nothing when it can. */
const blocked = (pod: ClusterObject, container: string) => (isRunning(pod, container) ? undefined : (waitingOf(pod, container)?.reason ?? "Not running"))

/**
 * The shells an object offers: every pod and container it runs, and the one
 * to open without choosing (a running default container first; a sidecar
 * only when no app container runs), as `kubectl exec` would pick it.
 */
export function useTerminal(sets: PodSets) {
  const terminals = useTerminals()
  const access = useAccess()
  const allowed = (pod: ClusterObject) => can(access, "create", execTarget(pod.$cluster, pod.metadata.namespace))
  const open = (pod: ClusterObject, container: string) => terminals.open(podRef(pod), container, SHELL)
  const pods = sets.groups.flatMap((g) => g.pods)
  const targets = pods.flatMap((pod) => containersOf(pod).map((container) => ({ pod, container })))
  const ready = (t: { pod: ClusterObject; container: string }) => allowed(t.pod) && isRunning(t.pod, t.container)
  const first = targets.find((t) => ready(t) && t.container === defaultContainer(t.pod)) ?? targets.find(ready)
  return { allowed, open, pods, targets, first, openFirst: () => first && open(first.pod, first.container) }
}

/**
 * "Terminal" in an object's actions menu: opens a shell in the terminal panel,
 * where it stays open while navigating. With one container to attach to, it
 * opens that; else a submenu offers any pod and container the object runs
 * (one section per workload, as in Logs; a pod's containers directly when
 * there is only the one pod), its default container marked. `shortcut`
 * names the key that opens the default one.
 */
export function TerminalMenuItem({ sets, shortcut }: { sets: PodSets; shortcut?: string }) {
  const { allowed, open, pods, targets, first } = useTerminal(sets)
  const anyAllowed = pods.some(allowed)

  // One container in all, or none the user may exec into: nothing to choose, so no menu.
  if (targets.length <= 1 || !anyAllowed) {
    const reason = !anyAllowed && pods.length ? `Your access policies don't allow exec in ${pods[0].metadata.namespace}.` : sets.loading ? "Finding pods…" : "No running container to attach to."
    return (
      <DropdownMenuItem disabled={!first} onSelect={() => first && open(first.pod, first.container)}>
        <SquareTerminal /> Terminal
        {first ? shortcut && <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut> : <DropdownMenuShortcut className="max-w-40 truncate" title={reason}>{reason}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    )
  }

  /**
   * A container of a pod, shown as `label` (the pod, when it is its only container):
   * disabled with the reason it can't be attached to, else marked when it is the default.
   */
  const containerItem = (pod: ClusterObject, c: string, label = c) => {
    const why = !allowed(pod) ? "No access" : blocked(pod, c)
    const isDefault = containersOf(pod).length > 1 && c === defaultContainer(pod)
    return (
      <DropdownMenuItem key={c} disabled={!!why} onSelect={() => open(pod, c)}>
        <span className="font-mono text-xs">{label}</span>
        {(why || isDefault) && <DropdownMenuShortcut>{why ?? "default"}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    )
  }

  const menu =
    pods.length === 1 ? (
      <>
        <DropdownMenuLabel className="text-xs text-muted-foreground">Containers</DropdownMenuLabel>
        {containersOf(pods[0]).map((c) => containerItem(pods[0], c))}
      </>
    ) : (
      sets.groups.map((g: PodGroup, i) => (
        <Fragment key={g.key}>
          {sets.groups.length > 1 && (
            <>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {g.kind} {g.name}
              </DropdownMenuLabel>
            </>
          )}
          {g.pods.map((pod) => {
            const containers = containersOf(pod)
            if (containers.length === 1) return <Fragment key={pod.metadata.name}>{containerItem(pod, containers[0], pod.metadata.name)}</Fragment>
            return (
              <DropdownMenuSub key={pod.metadata.name}>
                <DropdownMenuSubTrigger disabled={!allowed(pod)}>
                  <span className="font-mono text-xs">{pod.metadata.name}</span>
                  <DropdownMenuShortcut>{allowed(pod) ? `${containers.length} containers` : "No access"}</DropdownMenuShortcut>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>{containers.map((c) => containerItem(pod, c))}</DropdownMenuSubContent>
              </DropdownMenuSub>
            )
          })}
        </Fragment>
      ))
    )

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <SquareTerminal /> Terminal
        {first && shortcut && <DropdownMenuShortcut>{shortcut}</DropdownMenuShortcut>}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 w-auto max-w-md overflow-y-auto">{menu}</DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
