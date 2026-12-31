import { Cable } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { usePortForwards, useReconnectPortForward, useStopPortForward } from "@/api/hooks"
import { PortForwardList } from "@/components/molecules/PortForwardList"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { forwardAddress, isDown } from "@/lib/portForward"
import { cn } from "@/lib/utils"

/**
 * The top bar's port forwards, beside the scope: only there, run locally,
 * while any runs (started from an object's actions, "Port forward"). Its
 * count turns amber while one reconnects or failed; it opens the list, to
 * open, copy, reconnect or stop each.
 */
export function PortForwardsMenu() {
  const { data: forwards } = usePortForwards()
  const reconnect = useReconnectPortForward()
  const stop = useStopPortForward()
  const [open, setOpen] = useState(false)
  if (!forwards?.length) return null
  const troubled = forwards.some(isDown)
  const label = `${forwards.length} port forward${forwards.length === 1 ? "" : "s"}`
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip open={open ? false : undefined}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" aria-label={label} className="h-7 gap-1.5 px-2 text-xs font-normal">
              <Cable className="size-3.5" />
              <span className={cn("tabular-nums", troubled && "text-status-warning")}>{forwards.length}</span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Ports forwarded to pods, on this machine</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">Port forwards</div>
        <div className="max-h-96 overflow-y-auto">
          <PortForwardList
            forwards={forwards}
            onReconnect={(f) =>
              reconnect.mutate(f.id, {
                onError: (err) => toast.error(`Reconnecting ${forwardAddress(f)} failed`, { description: (err as Error).message }),
              })
            }
            onStop={(f) =>
              stop.mutate(f.id, {
                onSuccess: () => toast.success(`Stopped forwarding ${forwardAddress(f)}`),
                onError: (err) => toast.error(`Stopping ${forwardAddress(f)} failed`, { description: (err as Error).message }),
              })
            }
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
