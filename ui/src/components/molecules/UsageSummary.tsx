import { Cpu, MemoryStick } from "lucide-react"
import { Quantity } from "@/components/atoms/Quantity"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatQuantity, type QuantityUnit } from "@/lib/quantity"
import { cn } from "@/lib/utils"

/** One resource of what runs: what it uses now, against what it asked for. */
export interface UsageFigure {
  used: number
  /** Requests of the running containers; undefined when none sets one. */
  requested?: number
  /** Limits; undefined when some container sets none (no bound). */
  limit?: number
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
 * reads it: CPU and memory against requests and limits, then one row each.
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
      <div className="grid gap-3 sm:grid-cols-2">
        <Tile label="CPU" icon={<Cpu className="size-4" />} unit="cpu" figure={cpu} />
        <Tile label="Memory" icon={<MemoryStick className="size-4" />} unit="bytes" figure={memory} />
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

function Tile({ label, icon, unit, figure }: { label: string; icon: React.ReactNode; unit: QuantityUnit; figure: UsageFigure }) {
  const { used, requested, limit } = figure
  // Against the limit when there is one, else against the request.
  const of = limit ?? requested
  const pct = of ? Math.round((used / of) * 100) : undefined
  const tone = pct === undefined ? "bg-primary" : pct >= 95 ? "bg-status-critical" : pct >= 80 ? "bg-status-warning" : "bg-status-good"
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {icon} {label}
      </div>
      <div className="text-2xl font-semibold tabular-nums">
        <Quantity value={exact(used, unit)} unit={unit} />
      </div>
      {of !== undefined && (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${label} used of ${limit ? "limit" : "requests"}`}>
          <div className={cn("h-full rounded-full", tone)} style={{ width: `${Math.min(pct ?? 0, 100)}%` }} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {requested !== undefined ? `${pctOf(used, requested)} of ${formatQuantity(requested, unit)} requested` : "No requests set"}
        {" · "}
        {limit !== undefined ? `limit ${formatQuantity(limit, unit)}` : "no limit"}
      </p>
    </div>
  )
}

const pctOf = (v: number, of: number) => (of > 0 ? `${Math.round((v / of) * 100)}%` : "—")
