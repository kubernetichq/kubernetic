import { Cable } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { useCan, usePortForwards, useStartPortForward } from "@/api/hooks"
import type { PortForwardTarget } from "@/api/types"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { forwardAddress, forwardOf, forwardUrl, type Forwardable } from "@/lib/portForward"

type Target = Omit<PortForwardTarget, "port">

const openForward = (url: string) => window.open(url, "_blank", "noopener,noreferrer")

/**
 * Starts a forward, toasting it at once, then where it listens (with "Open")
 * or why it couldn't, in the same toast. The first forward also opens the top
 * bar's list (`PortForwardsMenu`).
 *
 * Through `mutateAsync`, not `mutate`'s callbacks: those don't run once the
 * caller has unmounted, and a menu item has, as soon as it is picked and the
 * menu closes, often before the forward answers. The toast would spin forever.
 */
function useForwardPort() {
  const start = useStartPortForward()
  const forward = (target: PortForwardTarget, localPort?: number, onStarted?: () => void) => {
    const what = `${target.object ?? (target.service ? `service/${target.service}` : `pod/${target.pod}`)}:${target.port}`
    const id = toast.loading(`Forwarding ${what}…`)
    start.mutateAsync({ target, localPort }).then(
      (f) => {
        toast.success(`Forwarding ${forwardAddress(f)}`, {
          id,
          description: `To ${f.target.object}:${f.target.port}, pod ${f.pod}:${f.podPort}`,
          action: { label: "Open", onClick: () => openForward(forwardUrl(f)) },
        })
        onStarted?.()
      },
      (err) => toast.error(`Forwarding ${what} failed`, { id, description: (err as Error).message }),
    )
  }
  return { forward, pending: start.isPending }
}

/**
 * "Port forward" in an object's actions menu, run locally: `kubectl
 * port-forward` to one of the ports it declares (a port already forwarded
 * opens instead, its local address beside it), or any other ("Other port…",
 * `onOther`). Disabled without `create` on `pods/portforward`.
 */
export function PortForwardMenuItem({ forwardable, onOther }: { forwardable: Forwardable; onOther: () => void }) {
  const { target, ports } = forwardable
  const { data: forwards } = usePortForwards()
  const allowed = useCan("create", { cluster: target.cluster, group: "", resource: "pods/portforward", namespace: target.namespace, namespaced: true })
  const { forward } = useForwardPort()
  if (!allowed) {
    const reason = `Your access policies don't allow port forwarding in ${target.namespace}.`
    return (
      <DropdownMenuItem disabled>
        <Cable /> Port forward
        <DropdownMenuShortcut className="max-w-40 truncate" title={reason}>
          {reason}
        </DropdownMenuShortcut>
      </DropdownMenuItem>
    )
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Cable /> Port forward
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 w-auto max-w-md overflow-y-auto">
        {ports.length > 0 && (
          <>
            <DropdownMenuLabel className="text-xs text-muted-foreground">Ports</DropdownMenuLabel>
            {ports.map((p) => {
              const running = forwardOf(forwards, target, p.port)
              return (
                <DropdownMenuItem
                  key={`${p.container ?? ""}/${p.port}`}
                  onSelect={() => (running ? openForward(forwardUrl(running)) : forward({ ...target, port: p.port }))}
                  title={running ? `Open ${forwardUrl(running)}` : `Forward a port on this machine to ${p.number}`}
                >
                  <span className="font-mono text-xs">{p.number}</span>
                  {p.name && <span className="text-xs text-muted-foreground">{p.name}</span>}
                  {(running || p.container) && <DropdownMenuShortcut>{running ? forwardAddress(running) : p.container}</DropdownMenuShortcut>}
                </DropdownMenuItem>
              )
            })}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={onOther}>Other port…</DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/** Forwards a port the object doesn't declare, or to a local port of the user's choosing. */
export function PortForwardDialog({ target, open, onOpenChange }: { target: Target; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [port, setPort] = useState("")
  const [local, setLocal] = useState("")
  const { forward, pending } = useForwardPort()
  const localPort = local.trim() ? Number(local) : undefined
  const localValid = localPort === undefined || (Number.isInteger(localPort) && localPort > 0 && localPort < 65536)
  const what = target.object ?? (target.service ? `service/${target.service}` : `pod/${target.pod}`)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!port.trim() || !localValid) return
    forward({ ...target, port: port.trim() }, localPort, () => onOpenChange(false))
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Port forward</DialogTitle>
            <DialogDescription>
              To <span className="font-mono">{what}</span> in {target.cluster} / {target.namespace}, from a port on this machine (127.0.0.1).
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="pf-port">{target.service ? "Service port" : "Pod port"}</Label>
            <Input id="pf-port" autoFocus placeholder="8080, or a port's name" value={port} onChange={(e) => setPort(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pf-local">Local port</Label>
            <Input id="pf-local" inputMode="numeric" placeholder="The same, when free; else any" value={local} onChange={(e) => setLocal(e.target.value)} aria-invalid={!localValid} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!port.trim() || !localValid || pending}>
              <Cable /> Forward
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
