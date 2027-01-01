import { ChartLine, TableIcon } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatTick, formatTime, formatValue, xTicks, yTicks, type SeriesUnit } from "@/lib/timeseries"
import { cn } from "@/lib/utils"
import { CARD_INNER_BOTTOM } from "./cardEdge"
import { MetricsTitle } from "./MetricsTitle"

/** One line: values at Unix seconds, oldest first; a step with no value is a gap. */
export interface TimeseriesSeries {
  key: string
  label: string
  points: [number, number][]
  /** Its own color (a chart group's), in place of the palette's by position. */
  color?: string
}

/** A value to compare the series with, on the same axis: a request, a limit. */
export interface TimeseriesReference {
  label: string
  value: number
}

/** The categorical palette, in its fixed order: a series keeps its color by position, never by rank. */
const MAX_SERIES = 8
const colorOf = (i: number, s?: TimeseriesSeries) => s?.color ?? `var(--viz-${i + 1})`

const PAD = { top: 10, right: 12, bottom: 24, left: 64 }

/** The card's body, whatever it shows (chart, table, loading, a note): the plot and its margins, so switching never moves the card. */
const bodyHeight = (plot: number) => plot + PAD.top + PAD.bottom
/** The legend's line and the gap above it; the card's padding (`p-4`). */
const LEGEND_ROOM = 20 + 12
const CARD_PAD = 16

/**
 * How one value moved over a time range, in detail: a line per series on one
 * axis (never two), with the references it is judged by (a request, a limit)
 * as labelled hairlines. Hovering, or arrow keys once focused, reads every
 * series at a moment; the table view lists every value. While it refetches,
 * the last render stays, faded, rather than flashing.
 */
export function TimeseriesCard({
  title,
  description,
  unit,
  series,
  references = [],
  start,
  end,
  step,
  loading,
  refreshing,
  error,
  note,
  height = 180,
  legend: expectsLegend,
  named,
  bare,
  queries,
}: {
  title: string
  description?: ReactNode
  unit: SeriesUnit
  series: TimeseriesSeries[]
  references?: TimeseriesReference[]
  /** The range, in Unix seconds, and the seconds between points. */
  start: number
  end: number
  step: number
  loading?: boolean
  refreshing?: boolean
  error?: ReactNode
  /** Said instead of the chart, e.g. why there's nothing to show. */
  note?: ReactNode
  /** Of the plot, besides the axis band. */
  height?: number
  /**
   * It will have a legend (several series, or references): a legend's row is
   * held while there is none yet (loading, an error, a note), so the card
   * keeps its height when the series arrive.
   */
  legend?: boolean
  /** The series are named by their labels (a schedule, a pod): one alone is named too, as nothing else says which it is. */
  named?: boolean
  /** No card around it: a screen that is the chart alone is the card. */
  bare?: boolean
  /** The PromQL behind it, as sent: said on the title's hover (`MetricsTitle`). */
  queries?: string[]
}) {
  const [table, setTable] = useState(false)
  // References at the same value (a request equal to its limit) are one line, named for all of them.
  const refs = references.reduce<TimeseriesReference[]>((out, r) => {
    const same = out.find((o) => o.value === r.value)
    if (same) same.label = `${same.label} = ${r.label}`
    else out.push({ ...r })
    return out
  }, [])
  // Series picked in the legend; none picked shows every one alike.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) =>
    setPicked((p) => {
      const next = new Set(p)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const shown = series.slice(0, MAX_SERIES)
  const empty = !shown.some((s) => s.points.length)
  const hasLegend = !loading && !error && !note && !empty && (named || shown.length > 1 || refs.length > 0)
  const showsTable = table && !loading && !error && !note && !empty
  const more = series.length > MAX_SERIES && <p className="text-xs text-muted-foreground">{series.length - MAX_SERIES} more not shown.</p>
  return (
    // As tall as its cell: beside a card with a legend, one without keeps the row's height.
    <section className={cn("flex h-full min-w-0 flex-col gap-3", !bare && "rounded-xl border bg-card p-4")}>
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">
            <MetricsTitle title={title} queries={queries} />
          </h3>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        {!loading && !error && !note && !empty ? (
          <ViewSwitch to={table ? "chart" : "table"} onClick={() => setTable(!table)} pressed={table} />
        ) : (
          // Its room is kept while there's nothing to switch to, so the description wraps alike before and after.
          <div aria-hidden inert className="invisible">
            <ViewSwitch to="table" onClick={() => {}} />
          </div>
        )}
      </header>
      {loading ? (
        <Skeleton style={{ height: bodyHeight(height) }} />
      ) : error || note || empty ? (
        <div className="flex items-center justify-center rounded-md border border-dashed px-4 text-center text-sm text-muted-foreground" style={{ height: bodyHeight(height) }}>
          {error ?? note ?? "No data in this range."}
        </div>
      ) : table ? (
        // To the card's edges, under a line, as a Page's card's table: its headers name the series, so no legend, and
        // it takes the legend's room and the card's padding below, so switching never moves the card.
        <>
          {more}
          <ValuesTable series={shown} unit={unit} height={bodyHeight(height) + (hasLegend || expectsLegend ? LEGEND_ROOM : 0) + CARD_PAD} />
        </>
      ) : (
        <Plot series={shown} references={refs} unit={unit} start={start} end={end} step={step} height={height} refreshing={refreshing} picked={picked} />
      )}
      {showsTable ? null : hasLegend ? (
        <Legend series={shown} named={named} references={refs} unit={unit} picked={picked} onToggle={toggle} onClear={() => setPicked(new Set())} />
      ) : (
        expectsLegend && <div aria-hidden className="h-5" />
      )}
      {!showsTable && more}
    </section>
  )
}

/** A card's switch between its chart and a table, beside its title: named for where it leads. */
export function ViewSwitch({ to, onClick, pressed }: { to: "chart" | "table"; onClick: () => void; pressed?: boolean }) {
  return (
    <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onClick} aria-pressed={pressed}>
      {to === "chart" ? <ChartLine /> : <TableIcon />} {to === "chart" ? "Chart" : "Table"}
    </Button>
  )
}

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

function Plot({
  series,
  references,
  unit,
  start,
  end,
  step,
  height,
  refreshing,
  picked,
}: {
  series: TimeseriesSeries[]
  references: TimeseriesReference[]
  unit: SeriesUnit
  start: number
  end: number
  step: number
  height: number
  refreshing?: boolean
  /** Series picked in the legend: the rest are drawn grey and faint, beneath them. None picked: all alike. */
  picked: ReadonlySet<string>
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const dimmed = (key: string) => picked.size > 0 && !picked.has(key)
  // Picked series draw last, over the faded ones; each keeps its own color either way.
  const order = series.map((s, i) => ({ s, i })).sort((a, b) => Number(!dimmed(a.s.key)) - Number(!dimmed(b.s.key)))
  const [hover, setHover] = useState<number>()

  const dataMax = Math.max(0, ...series.flatMap((s) => s.points.map(([, v]) => v)))
  // A reference far above the data would flatten it: those are listed in the legend instead.
  const onScale = references.filter((r) => r.value <= Math.max(dataMax * 3, 1e-9))
  const top = Math.max(dataMax, ...onScale.map((r) => r.value))
  // A little room over the highest, but none past a ratio's 100%.
  const ticks = yTicks(unit === "ratio" && top <= 1 ? Math.min(top * 1.05, 1) : top * 1.05, unit)
  const yMax = ticks[ticks.length - 1] || 1
  const plotW = Math.max(width - PAD.left - PAD.right, 1)
  const x = (t: number) => PAD.left + ((t - start) / Math.max(end - start, 1)) * plotW
  const y = (v: number) => PAD.top + height - (v / yMax) * height

  // Every moment any series has a value at, for the crosshair to snap to.
  const times = useMemo(() => [...new Set(series.flatMap((s) => s.points.map(([t]) => t)))].sort((a, b) => a - b), [series])
  const byTime = useMemo(() => series.map((s) => new Map(s.points)), [series])

  const path = (points: [number, number][]) => {
    let d = ""
    let prev: number | undefined
    for (const [t, v] of points) {
      // A missing step breaks the line rather than bridging it.
      d += `${prev === undefined || t - prev > step * 1.5 ? "M" : "L"}${x(t).toFixed(1)},${y(v).toFixed(1)}`
      prev = t
    }
    return d
  }
  const area = (points: [number, number][]) => {
    const runs: [number, number][][] = []
    let prev: number | undefined
    for (const p of points) {
      if (prev === undefined || p[0] - prev > step * 1.5) runs.push([])
      runs[runs.length - 1].push(p)
      prev = p[0]
    }
    return runs.map((r) => `${path(r)}L${x(r[r.length - 1][0]).toFixed(1)},${y(0)}L${x(r[0][0]).toFixed(1)},${y(0)}Z`).join("")
  }

  const nearest = (px: number) => {
    if (!times.length) return undefined
    const t = start + ((px - PAD.left) / plotW) * (end - start)
    let best = 0
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - t) < Math.abs(times[best] - t)) best = i
    return best
  }
  const at = hover === undefined ? undefined : times[hover]
  const total = bodyHeight(height)
  const span = end - start

  return (
    <div ref={ref} className={cn("relative transition-opacity", refreshing && "opacity-60")} style={{ height: total }}>
      {width > 0 && (
        <svg
          width={width}
          height={total}
          className="block touch-none outline-none focus-visible:rounded-md focus-visible:ring-[3px] focus-visible:ring-ring/50"
          tabIndex={0}
          role="img"
          aria-label={`${series.map((s) => s.label).join(", ")}: use the arrow keys to read values`}
          onPointerMove={(e) => setHover(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
          onPointerLeave={() => setHover(undefined)}
          onFocus={() => setHover((h) => h ?? (times.length ? times.length - 1 : undefined))}
          onBlur={() => setHover(undefined)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
            e.preventDefault()
            setHover((h) => Math.min(Math.max((h ?? times.length - 1) + (e.key === "ArrowLeft" ? -1 : 1), 0), times.length - 1))
          }}
        >
          {/* Grid and y axis: solid hairlines, one step off the surface. */}
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} shapeRendering="crispEdges" />
              <text x={PAD.left - 8} y={y(v)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">
                {v === 0 ? "0" : formatValue(v, unit)}
              </text>
            </g>
          ))}
          {xTicks(start, end).map((t) => {
            // A label at either end of the axis leans inward, so the card doesn't cut it.
            const anchor = x(t) > width - PAD.right - 28 ? "end" : x(t) < PAD.left + 28 ? "start" : "middle"
            return (
              <text key={t} x={x(t)} y={PAD.top + height + 16} textAnchor={anchor} className="fill-muted-foreground text-[10px] tabular-nums">
                {formatTick(t, span)}
              </text>
            )
          })}
          {/* References: labelled hairlines on the same axis. */}
          {onScale.map((r, i) => {
            // A label too near the one before moves to the other end, rather than over it.
            const crowded = i > 0 && Math.abs(y(r.value) - y(onScale[i - 1].value)) < 14
            return (
              <g key={r.label}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(r.value)} y2={y(r.value)} className="stroke-foreground/45" strokeWidth={1} shapeRendering="crispEdges" />
                <text x={crowded ? PAD.left + 4 : width - PAD.right} y={y(r.value) - 4} textAnchor={crowded ? "start" : "end"} className="fill-muted-foreground text-[10px]">
                  {r.label} {formatValue(r.value, unit)}
                </text>
              </g>
            )
          })}
          {series.length === 1 && <path d={area(series[0].points)} fill={colorOf(0, series[0])} opacity={0.1} />}
          {order.map(({ s, i }) => (
            <path
              key={s.key}
              d={path(s.points)}
              fill="none"
              stroke={dimmed(s.key) ? "var(--muted-foreground)" : colorOf(i, s)}
              strokeOpacity={dimmed(s.key) ? 0.3 : 1}
              strokeWidth={dimmed(s.key) ? 1.5 : 2}
              strokeLinejoin="round"
              strokeLinecap="round"
              className="transition-[stroke,stroke-opacity]"
            />
          ))}
          {at !== undefined && (
            <g pointerEvents="none">
              <line x1={x(at)} x2={x(at)} y1={PAD.top} y2={PAD.top + height} className="stroke-muted-foreground" strokeWidth={1} shapeRendering="crispEdges" />
              {order.map(({ s, i }) => {
                const v = byTime[i].get(at)
                if (v === undefined) return null
                return dimmed(s.key) ? (
                  <circle key={s.key} cx={x(at)} cy={y(v)} r={3} className="fill-muted-foreground stroke-card" fillOpacity={0.5} strokeWidth={2} />
                ) : (
                  <circle key={s.key} cx={x(at)} cy={y(v)} r={4} fill={colorOf(i, s)} className="stroke-card" strokeWidth={2} />
                )
              })}
            </g>
          )}
        </svg>
      )}
      {at !== undefined && (
        <div
          className="pointer-events-none absolute z-10 flex min-w-36 flex-col gap-1 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md"
          style={{ top: PAD.top, ...(x(at) > width / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }) }}
          role="status"
        >
          <span className="text-muted-foreground">{formatTime(at)}</span>
          {series.map((s, i) => {
            const v = byTime[i].get(at)
            return (
              <span key={s.key} className={cn("flex items-center gap-2", dimmed(s.key) && "opacity-50")}>
                <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: dimmed(s.key) ? "var(--muted-foreground)" : colorOf(i, s) }} />
                <span className="font-semibold tabular-nums">{v === undefined ? "-" : formatValue(v, unit)}</span>
                <span className="truncate text-muted-foreground">{s.label}</span>
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * What each line is, and the references. With several series, each entry is
 * a toggle: picking some brings them forward and fades the rest.
 */
function Legend({
  series,
  named,
  references,
  unit,
  picked,
  onToggle,
  onClear,
}: {
  series: TimeseriesSeries[]
  named?: boolean
  references: TimeseriesReference[]
  unit: SeriesUnit
  picked: ReadonlySet<string>
  onToggle: (key: string) => void
  onClear: () => void
}) {
  // Which ends have more past them, faded so the row says it scrolls.
  const ref = useRef<HTMLUListElement>(null)
  const [more, setMore] = useState({ before: false, after: false })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setMore({ before: el.scrollLeft > 1, after: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    el.addEventListener("scroll", measure, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener("scroll", measure)
    }
  }, [series, references])
  const fade = `linear-gradient(to right, ${more.before ? "transparent, black 1.5rem" : "black"}, ${more.after ? "black calc(100% - 1.5rem), transparent" : "black"})`
  return (
    // One row, scrolling sideways rather than wrapping: its height is known before the series arrive.
    // Padded by the focus ring's width (and back by margins), which the scroller would clip.
    <ul
      ref={ref}
      className="-m-[3px] flex items-center gap-x-1 overflow-x-auto p-[3px] text-xs whitespace-nowrap text-muted-foreground [scrollbar-width:none] *:shrink-0"
      style={{ maskImage: fade }}
    >
      {(named || series.length > 1) &&
        series.map((s, i) => {
          const on = picked.has(s.key)
          const faded = picked.size > 0 && !on
          return (
            <li key={s.key}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onToggle(s.key)}
                className={cn(
                  "flex items-center gap-1.5 rounded-sm px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
                  on && "bg-muted text-foreground",
                  faded && "opacity-50",
                )}
              >
                <span className="h-0.5 w-3 rounded-full" style={{ background: faded ? "var(--muted-foreground)" : colorOf(i, s) }} />
                {s.label}
              </button>
            </li>
          )
        })}
      {picked.size > 0 && (
        <li>
          <button type="button" onClick={onClear} className="rounded-sm px-1.5 py-0.5 underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">
            Show all
          </button>
        </li>
      )}
      {references.map((r) => (
        <li key={r.label} className="flex items-center gap-1.5 px-1.5 py-0.5">
          <span className="h-px w-3 bg-foreground/45" />
          {r.label} {formatValue(r.value, unit)}
        </li>
      ))}
    </ul>
  )
}

/** Every value, newest first: what the chart shows, without hovering. */
function ValuesTable({ series, unit, height }: { series: TimeseriesSeries[]; unit: SeriesUnit; height: number }) {
  const times = [...new Set(series.flatMap((s) => s.points.map(([t]) => t)))].sort((a, b) => b - a)
  const byTime = series.map((s) => new Map(s.points))
  return (
    // Past the card's padding to its sides and bottom, its corners inside the card's border; the outer cells line up with the title.
    // Its scrollbar starts under the header, a `TableHead`'s h-10 (index.css).
    <div data-table-scroller className={cn("-mx-4 -mb-4 overflow-auto border-t [--table-head-bg:var(--surface)] [--table-head:2.5rem]", CARD_INNER_BOTTOM)} style={{ height }}>
      <Table className="[&_tr>:first-child]:pl-4 [&_tr>:last-child]:pr-4">
        <TableHeader className="sticky top-0 bg-(--surface)">
          <TableRow>
            <TableHead>Time</TableHead>
            {series.map((s) => (
              <TableHead key={s.key} className="text-right">
                {s.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {times.map((t) => (
            <TableRow key={t}>
              <TableCell className="text-xs text-muted-foreground tabular-nums">{formatTime(t)}</TableCell>
              {byTime.map((m, i) => {
                const v = m.get(t)
                return (
                  <TableCell key={series[i].key} className="text-right text-xs tabular-nums">
                    {v === undefined ? "-" : formatValue(v, unit)}
                  </TableCell>
                )
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
