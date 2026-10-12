import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export function LabelChip({ k, v, className }: { k: string; v?: string; className?: string }) {
  return (
    <span className={cn("inline-flex max-w-full items-center overflow-hidden rounded-md border bg-muted/60 font-mono text-[11px] leading-5", className)}>
      <span className="truncate px-1.5 text-muted-foreground">{k}</span>
      {v !== undefined && v !== "" && <span className="truncate border-l bg-card dark:bg-background px-1.5">{v}</span>}
    </span>
  )
}

/** Kubernetes labels as key/value chips; overflow collapses into a "+N" chip. */
export function LabelChips({ labels, max = 3 }: { labels: Record<string, string> | undefined; max?: number }) {
  const entries = Object.entries(labels ?? {})
  if (!entries.length) return <span className="text-muted-foreground">—</span>
  const shown = entries.slice(0, max)
  const rest = entries.slice(max)
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map(([k, v]) => (
        <LabelChip key={k} k={k} v={v} />
      ))}
      {rest.length > 0 && (
        <Tooltip hoverable>
          <TooltipTrigger asChild>
            <span className="rounded-md border px-1.5 font-mono text-[11px] leading-5 text-muted-foreground">+{rest.length}</span>
          </TooltipTrigger>
          <TooltipContent className="flex max-w-sm flex-col gap-1">
            {rest.map(([k, v]) => (
              <span key={k} className="font-mono text-[11px]">
                {k}={v}
              </span>
            ))}
          </TooltipContent>
        </Tooltip>
      )}
    </span>
  )
}
