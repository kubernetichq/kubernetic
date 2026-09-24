import { TriangleAlert } from "lucide-react"
import type { ReactNode } from "react"
import type { Intent, MeterThreshold } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Skeleton } from "@/components/ui/skeleton"
import { formatQuantity, type QuantityUnit } from "@/lib/quantity"
import { cn } from "@/lib/utils"
import { METER_FILL, meterIntent } from "./StatCard"

export const DEFAULT_CAPACITY_METER: MeterThreshold[] = [
  { atLeast: 95, intent: "critical" },
  { atLeast: 80, intent: "warning" },
  { atLeast: 0, intent: "good" },
]

/** A part the card was given. `value` undefined: configured, but not known (`note` says why). */
export interface CapacityPart {
  value?: number
  note?: string
}

/** Limits, plus how many containers set none: their sum is then only a lower bound. */
export interface CapacityLimits extends CapacityPart {
  unset?: number
}

const pctOf = (v: number, total: number) => (total > 0 ? Math.round((v / total) * 100) : 0)
const clamp = (pct: number) => Math.max(0, Math.min(pct, 100))

/**
 * One resource against a total on one bar: requested as a shaded segment,
 * used as the fill inside it (colored by `meter`), limits as a tick (at the
 * end, with its percentage, when they add up past the total). A legend below
 * gives each figure and its share, and what is left to request.
 */
export function CapacityCard({
  label,
  unit,
  total,
  requested,
  limits,
  used,
  meter = DEFAULT_CAPACITY_METER,
  icon,
  loading,
  error,
  hint,
  narrowed,
}: {
  label: string
  unit: QuantityUnit
  total?: number
  requested?: CapacityPart
  limits?: CapacityLimits
  used?: CapacityPart
  meter?: Intent | MeterThreshold[]
  icon?: string
  loading?: boolean
  error?: string
  hint?: string
  /** Only some of the pods count: no "available", since the others take their share too. */
  narrowed?: boolean
}) {
  const t = total ?? 0
  const fmt = (v: number) => formatQuantity(v, unit)
  // The headline is what is used now, else what is requested.
  const lead = used?.value !== undefined ? { term: "used", value: used.value } : requested?.value !== undefined ? { term: "requested", value: requested.value } : undefined
  const leadPct = lead ? pctOf(lead.value, t) : 0
  const intent = meterIntent(meter, leadPct)
  const available = narrowed ? undefined : requested?.value !== undefined ? t - requested.value : used?.value !== undefined ? t - used.value : undefined
  // No container sets a limit (common for CPU): nothing to mark on the bar.
  const limitsNone = limits?.value === 0 && !!limits.unset
  const limitsPct = limits?.value !== undefined && !limitsNone ? pctOf(limits.value, t) : undefined
  const limitsLowerBound = !!limits?.unset

  return (
    <div className="flex h-full w-full flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        {icon && <DynamicIcon name={icon} className="size-3.5" />}
        <span className="truncate" title={label}>{label}</span>
      </div>
      {loading ? (
        <>
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-2.5 w-full" />
        </>
      ) : error ? (
        <p className="flex items-center gap-1.5 text-sm text-status-critical">
          <TriangleAlert className="size-4" /> {error}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-1.5">
            {lead ? (
              <>
                <span className="text-2xl font-semibold tracking-tight tabular-nums">{fmt(lead.value)}</span>
                <span className="text-sm text-muted-foreground tabular-nums">
                  {lead.term} of {fmt(t)} · {leadPct}%
                </span>
              </>
            ) : (
              <span className="text-2xl font-semibold tracking-tight tabular-nums">{fmt(t)}</span>
            )}
          </div>

          <div
            className="relative h-2.5 w-full rounded-full bg-muted"
            role="meter"
            aria-valuenow={leadPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${label}: ${lead ? `${leadPct}% ${lead.term}` : "no usage known"}`}
          >
            {requested?.value !== undefined && (
              <div className="absolute inset-y-0 left-0 rounded-full bg-primary/25" style={{ width: `${clamp(pctOf(requested.value, t))}%` }} />
            )}
            {used?.value !== undefined && (
              <div className={cn("absolute top-1/2 left-0 h-1.5 -translate-y-1/2 rounded-full", METER_FILL[intent])} style={{ width: `${clamp(pctOf(used.value, t))}%` }} />
            )}
            {limitsPct !== undefined && (
              <div
                className={cn("absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full", limitsPct > 100 ? "bg-status-critical" : "bg-foreground/70")}
                style={{ left: `${clamp(limitsPct)}%` }}
              />
            )}
          </div>

          <dl className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-x-3 gap-y-2 text-xs">
            <Figure term="Total" value={fmt(t)} note="What the nodes can allocate to pods" />
            {requested && (
              <Figure
                swatch={<span className="size-2 rounded-sm bg-primary/25 ring-1 ring-primary/40" />}
                term="Requested"
                value={requested.value !== undefined ? fmt(requested.value) : "—"}
                pct={requested.value !== undefined ? pctOf(requested.value, t) : undefined}
                note={requested.note ?? (narrowed ? "Reserved by these pods' requests" : "Reserved by pods' requests: what the scheduler counts")}
              />
            )}
            {limits && (
              <Figure
                swatch={<span className={cn("h-2.5 w-0.5 rounded-full", limitsPct !== undefined && limitsPct > 100 ? "bg-status-critical" : "bg-foreground/70")} />}
                term="Limits"
                value={limitsNone ? "Not set" : limits.value !== undefined ? `${limitsLowerBound ? "≥ " : ""}${fmt(limits.value)}` : "—"}
                pct={limitsPct}
                critical={limitsPct !== undefined && limitsPct > 100}
                note={
                  limits.note ??
                  [
                    "The most pods may use: their limits",
                    limitsPct !== undefined && limitsPct > 100 ? "More than the nodes have: overcommitted" : undefined,
                    limitsLowerBound ? `${limits.unset} container${limits.unset === 1 ? " sets" : "s set"} no limit, so may use more` : undefined,
                  ]
                    .filter(Boolean)
                    .join(". ")
                }
              />
            )}
            {used && (
              <Figure
                swatch={<span className={cn("size-2 rounded-sm", METER_FILL[intent])} />}
                term="Used"
                value={used.value !== undefined ? fmt(used.value) : "—"}
                pct={used.value !== undefined ? pctOf(used.value, t) : undefined}
                note={used.note ?? "Measured now by metrics-server, including the system's own share"}
              />
            )}
            {available !== undefined &&
              (available >= 0 ? (
                <Figure term="Available" value={fmt(available)} note={requested?.value !== undefined ? "Not yet requested: what the scheduler can still place" : "Not in use now"} />
              ) : (
                <Figure term="Over by" value={fmt(-available)} critical note="Requested past what the nodes can allocate" />
              ))}
          </dl>
        </>
      )}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function Figure({ term, value, pct, swatch, note, critical }: { term: string; value: string; pct?: number; swatch?: ReactNode; note?: string; critical?: boolean }) {
  return (
    <div className="min-w-0" title={note}>
      <dt className="flex items-center gap-1.5 truncate text-muted-foreground">
        {swatch}
        {term}
      </dt>
      <dd className={cn("truncate font-medium tabular-nums", critical && "text-status-critical")}>
        {value}
        {pct !== undefined && <span className="ml-1 font-normal text-muted-foreground">{pct}%</span>}
      </dd>
    </div>
  )
}
