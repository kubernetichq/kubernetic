import type { Intent } from "@/api/idp"
import { intentOf } from "@/lib/status"
import { cn } from "@/lib/utils"
import { TruncatedText } from "./TruncatedText"

const DOT: Record<Intent, string> = {
  good: "bg-status-good",
  warning: "bg-status-warning",
  critical: "bg-status-critical",
  info: "bg-status-info",
  neutral: "bg-status-neutral",
}

const TINT: Record<Intent, string> = {
  good: "bg-status-good/10 border-status-good/25",
  warning: "bg-status-warning/15 border-status-warning/40",
  critical: "bg-status-critical/10 border-status-critical/30",
  info: "bg-status-info/10 border-status-info/25",
  neutral: "bg-muted border-border",
}

export function StatusDot({ intent, className }: { intent: Intent; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", DOT[intent], className)} />
}

/**
 * A status word with its intent. Color never carries meaning alone: the word is always shown.
 * A long one (CNPG's "Waiting for the instances to become active") is cut to
 * its column, all of it on hover, rather than widening the column.
 */
export function StatusBadge({
  value,
  intent,
  intents,
  className,
}: {
  value: unknown
  intent?: Intent
  intents?: Record<string, Intent>
  className?: string
}) {
  if (value === undefined || value === null || value === "") return <span className="text-muted-foreground">—</span>
  const i = intent ?? intentOf(value, intents)
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-[min(28rem,100%)] items-center gap-1.5 rounded-full border px-2 text-xs font-medium whitespace-nowrap text-foreground",
        TINT[i],
        className,
      )}
    >
      <StatusDot intent={i} />
      <TruncatedText text={String(value)} className="min-w-0" />
    </span>
  )
}
