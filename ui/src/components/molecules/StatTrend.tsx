import { useId } from "react"
import { formatTime, formatValue, type SeriesUnit } from "@/lib/timeseries"
import { useWidth } from "./TimeseriesCard"

const GAP = 2
/** How many steps off the range's edge a first or last point may be and still take it. */
const SNAP = 2

/**
 * A stat's history, drawn along the bottom of its card, behind the number:
 * one bar per step from zero, or an area, in the theme's primary color
 * fading into the card. The latest bar, now, stands out a little. Each bar
 * tells its time and value on hover. `start` and `end` are the first and
 * last step (seconds).
 *
 * It fills the card from border to border: a first or last point within
 * `SNAP` steps of `start` or `end` is the edge (an answer fetched a step
 * before this render, or a sample Prometheus hasn't taken yet), and the
 * area runs from the first point to the last, not between slot centers.
 * Only a history shorter than the range (a cluster monitored since) leaves
 * room on its side.
 */
export function StatTrend({ label, points, start, end, step, style = "area", unit = "number" }: { label: string; points: [number, number][]; start: number; end: number; step: number; style?: "area" | "bars"; unit?: SeriesUnit }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  // Safe in `url(#…)`, which React's ids (`:r1:`, `«r1»`) aren't everywhere.
  const id = `trend${useId().replace(/[^\w-]/g, "")}`
  const fill = `${id}-fill`
  const now = `${id}-now`
  const height = 48
  const first = points[0]?.[0]
  const last = points.at(-1)?.[0]
  const from = first !== undefined && Math.abs(first - start) <= SNAP * step ? first : start
  const to = last !== undefined && Math.abs(last - end) <= SNAP * step ? last : end
  const slots = Math.max(1, (to - from) / step + 1)
  const slot = width / slots
  // To the highest value, however small (a fraction of a core); all zero stays flat.
  const max = Math.max(0, ...points.map(([, v]) => v)) || 1
  const x = (t: number) => ((t - from) / step) * slot
  const y = (v: number) => height - (v / max) * (height - 4)
  const values = points.map(([, v]) => v)
  // The area's points, edge to edge; one alone is a level line across.
  const line = to > from ? points.map(([t, v]) => [((t - from) / (to - from)) * width, y(v)]) : points.length ? [[0, y(points[0][1])], [width, y(points[0][1])]] : []
  const summary = points.length ? `${label}: ${formatValue(Math.min(...values), unit)} to ${formatValue(Math.max(...values), unit)} over this time range` : undefined

  return (
    <div ref={ref} className="pointer-events-none absolute inset-x-0 bottom-0 h-12 overflow-hidden rounded-b-xl">
      {width > 0 && points.length > 0 && (
        <svg width={width} height={height} role="img" aria-label={summary} className="pointer-events-auto block">
          <defs>
            <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity={style === "bars" ? 0.12 : 0.08} />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.02} />
            </linearGradient>
            <linearGradient id={now} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.6} />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity={0.08} />
            </linearGradient>
          </defs>
          {style === "bars" ? (
            points.map(([t, v]) => {
              const w = Math.max(1, slot - GAP)
              return (
                <g key={t}>
                  <title>{`${formatTime(t)}: ${formatValue(v, unit)}`}</title>
                  {/* The whole slot answers hover, not only the bar. */}
                  <rect x={x(t)} y={0} width={slot} height={height} fill="transparent" />
                  {v > 0 && <rect x={x(t) + GAP / 2} y={y(v)} width={w} height={height - y(v)} rx={Math.min(2, w / 2)} fill={`url(#${t === last ? now : fill})`} />}
                </g>
              )
            })
          ) : (
            <>
              <title>{summary}</title>
              <path d={`M${line[0][0]},${height} ${line.map(([lx, ly]) => `L${lx},${ly}`).join(" ")} L${line.at(-1)![0]},${height}Z`} fill={`url(#${fill})`} />
              <path d={line.map(([lx, ly], i) => `${i ? "L" : "M"}${lx},${ly}`).join(" ")} fill="none" stroke="var(--primary)" strokeOpacity={0.55} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
            </>
          )}
        </svg>
      )}
    </div>
  )
}
