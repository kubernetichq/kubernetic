import { TriangleAlert } from "lucide-react"
import type { Intent, MeterThreshold } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Skeleton } from "@/components/ui/skeleton"
import { formatQuantity, type QuantityUnit } from "@/lib/quantity"
import { Meter } from "./StatCard"

export const DEFAULT_CAPACITY_METER: MeterThreshold[] = [
  { atLeast: 95, intent: "critical" },
  { atLeast: 80, intent: "warning" },
  { atLeast: 0, intent: "good" },
]

/**
 * How much of a total is used: "used / total", a meter, and what's left
 * available (or how far past the total it is: requests can overcommit).
 */
export function CapacityCard({
  label,
  unit,
  used,
  total,
  usedLabel = "Used",
  meter = DEFAULT_CAPACITY_METER,
  icon,
  loading,
  error,
  hint,
}: {
  label: string
  unit: QuantityUnit
  used?: number
  total?: number
  usedLabel?: string
  meter?: Intent | MeterThreshold[]
  icon?: string
  loading?: boolean
  error?: string
  hint?: string
}) {
  const u = used ?? 0
  const t = total ?? 0
  const pct = t > 0 ? Math.round((u / t) * 100) : undefined
  const available = t - u
  return (
    <div className="flex h-full w-full flex-col gap-2 rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        {icon && <DynamicIcon name={icon} className="size-3.5" />}
        <span className="truncate" title={label}>{label}</span>
      </div>
      {loading ? (
        <Skeleton className="h-8 w-28" />
      ) : error ? (
        <p className="flex items-center gap-1.5 text-sm text-status-critical">
          <TriangleAlert className="size-4" /> {error}
        </p>
      ) : (
        <>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold tracking-tight tabular-nums">{formatQuantity(u, unit)}</span>
            <span className="text-sm text-muted-foreground tabular-nums">/ {formatQuantity(t, unit)}</span>
          </div>
          {pct !== undefined && <Meter label={label} pct={pct} meter={meter} />}
          <dl className="grid grid-cols-3 gap-2 text-xs">
            <Figure term="Total" value={formatQuantity(t, unit)} />
            <Figure term={usedLabel} value={formatQuantity(u, unit)} />
            {available >= 0 ? (
              <Figure term="Available" value={formatQuantity(available, unit)} />
            ) : (
              <Figure term="Over by" value={formatQuantity(-available, unit)} critical />
            )}
          </dl>
        </>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function Figure({ term, value, critical }: { term: string; value: string; critical?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-muted-foreground">{term}</dt>
      <dd className={critical ? "truncate font-medium text-status-critical tabular-nums" : "truncate font-medium tabular-nums"}>{value}</dd>
    </div>
  )
}
