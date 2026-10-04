import type { MeterThreshold } from "@/api/idp"
import { Quantity } from "@/components/atoms/Quantity"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatQuantity, type QuantityUnit } from "@/lib/quantity"
import { StatCard } from "./StatCard"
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
    history && `trend: last ${Math.round((history.end - history.start) / 60)} min`,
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
      className={history && "pb-14"}
    />
  )
}
