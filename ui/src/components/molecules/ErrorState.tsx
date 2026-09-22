import { Lock, TriangleAlert, Unplug } from "lucide-react"
import type { ReactNode } from "react"
import type { ClusterError } from "@/api/types"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area"
import { cn } from "@/lib/utils"

function describe(status: number | undefined) {
  if (status === 403) return { icon: Lock, title: "You don't have access" }
  if (status === 404) return { icon: TriangleAlert, title: "Not found" }
  if (status === 503) return { icon: Unplug, title: "Cluster unreachable" }
  if (status === 409) return { icon: TriangleAlert, title: "Conflict" }
  if (status === 422) return { icon: TriangleAlert, title: "Invalid" }
  return { icon: TriangleAlert, title: "Something went wrong" }
}

/** An API error, explained by its HTTP status. */
export function ErrorState({ error, action, className }: { error: unknown; action?: ReactNode; className?: string }) {
  const e = error as { status?: number; message?: string } | undefined
  const { icon: Icon, title } = describe(e?.status)
  return (
    <div className={cn("flex flex-col items-center gap-2 px-6 py-8 text-center", className)} role="alert">
      <div className={cn("flex size-10 items-center justify-center rounded-full", e?.status === 403 ? "bg-muted text-muted-foreground" : "bg-status-critical/10 text-status-critical")}>
        <Icon className="size-5" />
      </div>
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-lg font-mono text-xs break-words text-muted-foreground">{e?.message ?? String(error)}</p>
      {action}
    </div>
  )
}

/** Shown above fan-out results when some clusters failed: the data is partial. */
export function PartialErrorBanner({ errors, className }: { errors: ClusterError[]; className?: string }) {
  if (!errors.length) return null
  return (
    <Alert className={cn("min-w-0 overflow-hidden border-status-warning/40 bg-status-warning/10 py-2", className)}>
      <Unplug className="size-4" />
      <AlertTitle className="text-[13px]">
        Partial results — {errors.length} cluster{errors.length > 1 ? "s" : ""} didn't respond
      </AlertTitle>
      <AlertDescription className="min-w-0 text-xs">
        {errors.map((e) => (
          // Radix scrollbar, not the native one: macOS widens its overlay bar on hover, over the text.
          <ScrollArea key={e.cluster} className="min-w-0">
            <span className="block pb-2 font-mono whitespace-nowrap">
              {e.cluster}: {e.message}
            </span>
            <ScrollBar orientation="horizontal" className="data-horizontal:h-1.5 [&>[data-slot=scroll-area-thumb]]:bg-foreground/15" />
          </ScrollArea>
        ))}
      </AlertDescription>
    </Alert>
  )
}
