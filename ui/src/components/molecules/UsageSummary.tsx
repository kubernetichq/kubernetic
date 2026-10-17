import { useEffect, useRef, useState } from "react"
import type { MeterThreshold } from "@/api/idp"
import { Quantity } from "@/components/atoms/Quantity"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatQuantity, type QuantityUnit } from "@/lib/quantity"
import { cn } from "@/lib/utils"
import { METER_FILL, meterIntent, StatCard } from "./StatCard"
import { StatTrend } from "./StatTrend"

/** What a figure was over time: a value at each step's Unix seconds, oldest first, a step with none left out. */
export interface UsageTrend {
  points: [number, number][]
  /** The first and last step, and the seconds between two. */
  start: number
  end: number
  step: number
}

/** One resource of what runs: what it uses now, against what it asked for. */
export interface UsageFigure {
  used: number
  /** Requests of the running containers; undefined when none sets one. */
  requested?: number
  /** Limits; undefined when some container sets none (no bound). */
  limit?: number
  /** What it used over time: drawn behind, as a stat's trend is. */
  history?: UsageTrend
  /** The history is still on its way: its room is kept, so nothing jumps when it comes. */
  historyLoading?: boolean
}

export interface UsageRow {
  key: string
  name: string
  cpu?: number
  memory?: number
}

const exact = (v: number, unit: QuantityUnit) => (unit === "cpu" ? `${Math.round(v * 1000)}m` : `${Math.round(v / 2 ** 20)}Mi`)

/**
 * What a set of pods (or one pod's containers) uses now, as `kubectl top`
 * reads it: CPU and memory against requests and limits, each a stat card as
 * a Page's are, then one row each.
 * `note` says why there's nothing to show: no running pods, no metrics-server.
 */
export function UsageSummary({
  cpu,
  memory,
  rows,
  rowLabel = "Pod",
  loading,
  note,
}: {
  cpu?: UsageFigure
  memory?: UsageFigure
  rows: UsageRow[]
  rowLabel?: string
  loading?: boolean
  note?: string
}) {
  if (loading) return <Skeleton className="h-28" />
  if (note || !cpu || !memory) return <p className="text-sm text-muted-foreground">{note ?? "No usage reported."}</p>
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Tile label="CPU" icon="cpu" unit="cpu" figure={cpu} />
        <Tile label="Memory" icon="memory-stick" unit="bytes" figure={memory} />
      </div>
      {rows.length > 1 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{rowLabel}</TableHead>
              <TableHead className="text-right">CPU</TableHead>
              <TableHead className="text-right">Memory</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-mono text-xs">{r.name}</TableCell>
                <TableCell className="text-right">{r.cpu === undefined ? <span className="text-muted-foreground">—</span> : <Quantity value={exact(r.cpu, "cpu")} unit="cpu" />}</TableCell>
                <TableCell className="text-right">{r.memory === undefined ? <span className="text-muted-foreground">—</span> : <Quantity value={exact(r.memory, "bytes")} unit="bytes" />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}

/** Green, amber from 80% of what it is held to, red from 95%. */
const TONE: MeterThreshold[] = [
  { atLeast: 0, intent: "good" },
  { atLeast: 80, intent: "warning" },
  { atLeast: 95, intent: "critical" },
]

const pctOf = (v: number, of: number) => (of > 0 ? `${Math.round((v / of) * 100)}%` : "—")

/** The figure against its limit when there is one, else against its request, over its past. */
function Tile({ label, icon, unit, figure }: { label: string; icon: string; unit: QuantityUnit; figure: UsageFigure }) {
  const { used, requested, limit, history } = figure
  const hint = [
    requested !== undefined ? `${pctOf(used, requested)} of ${formatQuantity(requested, unit)} requested` : "No requests set",
    limit !== undefined ? `limit ${formatQuantity(limit, unit)}` : "no limit",
    history ? `trend: last ${Math.round((history.end - history.start) / 60)} min` : figure.historyLoading && "trend: loading",
  ]
  return (
    <StatCard
      label={label}
      icon={icon}
      value={used}
      total={limit ?? requested}
      meter={TONE}
      format={(n) => formatQuantity(n, unit)}
      hint={hint.filter(Boolean).join(" · ")}
      trend={history && <StatTrend label={label} unit={unit} {...history} />}
      // Room for the trend under the hint, which a Page's stats don't carry over one.
      className={history || figure.historyLoading ? "pb-14" : undefined}
    />
  )
}

/**
 * What runs uses now, small enough to sit beside an object's name: CPU and
 * memory, each with a meter against its limit (else its request), and the
 * whole `UsageSummary` (tiles, trend, a row each) on hover or focus.
 * Nothing at all while it loads or has nothing to show (no metrics-server,
 * no running pods): the header doesn't make room for what isn't there.
 * Open, it stays open for the next object stepped to with ↑/↓, so pods
 * compare one after another (`keptOpenUntil`).
 */
export function UsageBadge({ cpu, memory, rows, rowLabel, loading, note }: Parameters<typeof UsageSummary>[0]) {
  const [open, setOpen] = useState(() => Date.now() < keptOpenUntil)
  // A card carried over from the object before is already open: it doesn't fade in again.
  const [carried, setCarried] = useState(open)
  const openRef = useRef(open)
  openRef.current = open
  // Stepping renders the next object's screen before this one goes: so while open, a badge that mounts opens.
  useEffect(() => void (open && (keptOpenUntil = Infinity)), [open])
  // Once gone, only for a moment.
  useEffect(() => () => void (openRef.current && (keptOpenUntil = Date.now() + KEEP_OPEN_MS)), [])
  if (loading || note || !cpu || !memory) return null
  return (
    <HoverCard open={open} onOpenChange={(o) => (o || (keptOpenUntil = 0), setOpen(o), setCarried(false))}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          aria-label={`Usage: CPU ${formatQuantity(cpu.used, "cpu")}, memory ${formatQuantity(memory.used, "bytes")}`}
          className="inline-flex h-5 items-center gap-2.5 rounded-md border bg-card px-1.5 text-xs text-muted-foreground tabular-nums outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-background"
        >
          <Chip icon="cpu" unit="cpu" figure={cpu} />
          <Chip icon="memory-stick" unit="bytes" figure={memory} />
        </button>
      </HoverCardTrigger>
      <HoverCardContent align="start" className={cn("flex w-[36rem] max-w-[calc(var(--screen-vw)-2rem)] flex-col gap-3 p-3", carried && "data-open:animate-none")}>
        <p className="text-sm font-semibold">
          Usage <span className="font-normal text-muted-foreground">· now, from metrics-server</span>
        </p>
        {/* A workload of many pods scrolls its rows inside the card, not past the screen. */}
        <div className="max-h-[calc(var(--screen-vh)-10rem)] overflow-y-auto">
          <UsageSummary cpu={cpu} memory={memory} rows={rows} rowLabel={rowLabel} />
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}

/**
 * Until when a badge that mounts opens its card: for as long as one is open,
 * then, once it unmounts, long enough for the next object's metrics to
 * arrive, so leaving the screen for good doesn't open the card on a later one.
 */
let keptOpenUntil = 0
const KEEP_OPEN_MS = 5000

/** One figure, with a meter only when there is something to hold it to. */
function Chip({ icon, unit, figure }: { icon: string; unit: QuantityUnit; figure: UsageFigure }) {
  const of = figure.limit ?? figure.requested
  const pct = of ? Math.round((figure.used / of) * 100) : undefined
  return (
    <span className="inline-flex items-center gap-1">
      <DynamicIcon name={icon} className="size-3" />
      <span className="text-foreground">{formatQuantity(figure.used, unit)}</span>
      {pct !== undefined && (
        <span aria-hidden className="h-1 w-6 overflow-hidden rounded-full bg-muted">
          <span className={cn("block h-full rounded-full", METER_FILL[meterIntent(TONE, pct)])} style={{ width: `${Math.min(pct, 100)}%` }} />
        </span>
      )}
    </span>
  )
}
