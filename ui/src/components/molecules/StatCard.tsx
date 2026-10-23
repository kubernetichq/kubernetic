import { Filter, TriangleAlert, X } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"
import type { Intent, MeterThreshold } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { StatusDot } from "@/components/atoms/StatusBadge"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

const VALUE_TONE: Record<Intent, string> = {
  good: "",
  warning: "",
  critical: "text-status-critical",
  info: "",
  neutral: "",
}

export const METER_FILL: Record<Intent, string> = {
  good: "bg-status-good",
  warning: "bg-status-warning",
  critical: "bg-status-critical",
  info: "bg-status-info",
  neutral: "bg-status-neutral",
}

/** A fixed intent, or the highest threshold `pct` reaches (neutral if none). */
export function meterIntent(meter: Intent | MeterThreshold[], pct: number): Intent {
  if (!Array.isArray(meter)) return meter
  return [...meter].sort((a, b) => b.atLeast - a.atLeast).find((t) => pct >= t.atLeast)?.intent ?? "neutral"
}

/** A thin bar filled to `pct` (capped at 100), colored by `meter`, with the percentage beside it. */
export function Meter({ label, pct, meter }: { label: string; pct: number; meter: Intent | MeterThreshold[] }) {
  return (
    <div className="mt-auto flex items-center gap-2">
      <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted" role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${label}: ${pct}%`}>
        <div className={cn("h-full rounded-full", METER_FILL[meterIntent(meter, pct)])} style={{ width: `${Math.min(pct, 100)}%` }} />
      </div>
      <span className="text-xs text-muted-foreground tabular-nums">{pct}%</span>
    </div>
  )
}

/**
 * A headline number. With `total`, reads "value / total" plus a thin meter,
 * colored by `meter` (default `good`).
 * With `onClick` it becomes a toggle (e.g. "filter tables to these objects"),
 * a button over the whole card; with `titleLink` its title leads there (the
 * table of what it counts), above that button.
 */
export function StatCard({
  label,
  value,
  total,
  intent = "neutral",
  meter = "good",
  icon,
  loading,
  error,
  hint,
  selected,
  onClick,
  trend,
  titleLink,
  format = String,
  className,
}: {
  label: string
  value?: number
  total?: number
  intent?: Intent
  meter?: Intent | MeterThreshold[]
  icon?: string
  loading?: boolean
  error?: string
  hint?: string
  selected?: boolean
  onClick?: () => void
  /** Drawn behind the content: its history (`StatTrend`). */
  trend?: ReactNode
  /** Where the title leads, with its tooltip. */
  titleLink?: { to: string; label: string }
  /** How `value` and `total` read, e.g. `6 cores`. Default: the plain number. */
  format?: (n: number) => string
  className?: string
}) {
  const pct = total ? Math.round(((value ?? 0) / total) * 100) : undefined
  return (
    <div
      className={cn(
        "group/stat relative isolate flex h-full w-full flex-col gap-2 rounded-xl border bg-card p-4 text-left",
        onClick && "transition-colors hover:border-primary/40 hover:bg-accent/40 has-[>button:focus-visible]:ring-3 has-[>button:focus-visible]:ring-ring/50",
        selected && "border-primary bg-primary/5 ring-1 ring-primary hover:bg-primary/5",
        className,
      )}
    >
      {trend && <div className="absolute inset-0 -z-10">{trend}</div>}
      {onClick && (
        <button
          type="button"
          onClick={onClick}
          aria-pressed={!!selected}
          aria-label={label}
          title={selected ? "Click to clear the filter" : "Click to filter"}
          className="absolute inset-0 cursor-pointer rounded-xl outline-none"
        />
      )}
      <div className="flex w-full items-center gap-2 text-xs font-medium text-muted-foreground">
        {icon && <DynamicIcon name={icon} className="size-3.5" />}
        {titleLink ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Link to={titleLink.to} className="relative z-10 truncate rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50">
                {label}
              </Link>
            </TooltipTrigger>
            <TooltipContent>{titleLink.label}</TooltipContent>
          </Tooltip>
        ) : (
          <span className="truncate">{label}</span>
        )}
        <span className="ml-auto flex items-center gap-1.5">
          {selected ? (
            <span className="flex h-4 items-center gap-1 rounded-full border bg-muted px-1.5 text-[10px] leading-none font-medium text-foreground">
              <Filter className="size-2.5" /> Filtering <X className="size-2.5" />
            </span>
          ) : (
            onClick && !loading && !error && <Filter aria-hidden className="size-3 opacity-0 transition-opacity group-hover/stat:opacity-60" />
          )}
          {intent !== "neutral" && !loading && !error && <StatusDot intent={intent} />}
        </span>
      </div>
      {loading ? (
        <Skeleton className="h-8 w-20" />
      ) : error ? (
        <p className="flex items-center gap-1.5 text-sm text-status-critical">
          <TriangleAlert className="size-4" /> {error}
        </p>
      ) : (
        <div className="flex items-baseline gap-1.5">
          <span className={cn("text-3xl font-semibold tracking-tight tabular-nums", VALUE_TONE[intent])}>{format(value ?? 0)}</span>
          {total !== undefined && <span className="text-sm text-muted-foreground tabular-nums">/ {format(total)}</span>}
        </div>
      )}
      {pct !== undefined && !loading && !error && <Meter label={label} pct={pct} meter={meter} />}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
