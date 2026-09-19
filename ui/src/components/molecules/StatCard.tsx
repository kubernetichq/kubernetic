import { TriangleAlert } from "lucide-react"
import type { Intent } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { StatusDot } from "@/components/atoms/StatusBadge"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const VALUE_TONE: Record<Intent, string> = {
  good: "",
  warning: "",
  critical: "text-status-critical",
  info: "",
  neutral: "",
}

/** A headline number. With `total`, reads "value / total" plus a thin meter. */
export function StatCard({
  label,
  value,
  total,
  intent = "neutral",
  icon,
  loading,
  error,
  hint,
  className,
}: {
  label: string
  value?: number
  total?: number
  intent?: Intent
  icon?: string
  loading?: boolean
  error?: string
  hint?: string
  className?: string
}) {
  const pct = total ? Math.round(((value ?? 0) / total) * 100) : undefined
  return (
    <div className={cn("flex h-full flex-col gap-2 rounded-xl border bg-card p-4", className)}>
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        {icon && <DynamicIcon name={icon} className="size-3.5" />}
        <span className="truncate">{label}</span>
        {intent !== "neutral" && !loading && !error && <StatusDot intent={intent} className="ml-auto" />}
      </div>
      {loading ? (
        <Skeleton className="h-8 w-20" />
      ) : error ? (
        <p className="flex items-center gap-1.5 text-sm text-status-critical">
          <TriangleAlert className="size-4" /> {error}
        </p>
      ) : (
        <div className="flex items-baseline gap-1.5">
          <span className={cn("text-3xl font-semibold tracking-tight tabular-nums", VALUE_TONE[intent])}>{value ?? 0}</span>
          {total !== undefined && <span className="text-sm text-muted-foreground tabular-nums">/ {total}</span>}
        </div>
      )}
      {pct !== undefined && !loading && !error && (
        <div className="mt-auto flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted" role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${label}: ${pct}%`}>
            <div className={cn("h-full rounded-full", pct === 100 ? "bg-status-good" : pct >= 80 ? "bg-status-warning" : "bg-status-critical")} style={{ width: `${pct}%` }} />
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">{pct}%</span>
        </div>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
