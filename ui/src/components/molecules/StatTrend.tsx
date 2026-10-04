import { useId } from "react"
import { formatTime, formatValue, type SeriesUnit } from "@/lib/timeseries"
import { useWidth } from "./TimeseriesCard"

const GAP = 2

/**
 * A stat's history, drawn along the bottom of its card, behind the number:
 * one bar per step from zero, or an area, in the theme's primary color
 * fading into the card. The latest bar, now, stands out a little. Each bar
 * tells its time and value on hover. `start` and `end` are the first and
 * last step (seconds).
 */
export function StatTrend({ label, points, start, end, step, style = "area", unit = "number" }: { label: string; points: [number, number][]; start: number; end: number; step: number; style?: "area" | "bars"; unit?: SeriesUnit }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  // Safe in `url(#…)`, which React's ids (`:r1:`, `«r1»`) aren't everywhere.
  const id = `trend${useId().replace(/[^\w-]/g, "")}`
  const fill = `${id}-fill`
  const now = `${id}-now`
  const height = 48
  const slots = Math.max(1, (end - start) / step + 1)
  const slot = width / slots
  // To the highest value, however small (a fraction of a core); all zero stays flat.
  const max = Math.max(0, ...points.map(([, v]) => v)) || 1
  const x = (t: number) => ((t - start) / step) * slot
  const y = (v: number) => height - (v / max) * (height - 4)
  const values = points.map(([, v]) => v)
  const last = points.at(-1)?.[0]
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
              <path d={`M${x(points[0][0]) + slot / 2},${height} ${points.map(([t, v]) => `L${x(t) + slot / 2},${y(v)}`).join(" ")} L${x(last!) + slot / 2},${height}Z`} fill={`url(#${fill})`} />
              <path d={points.map(([t, v], i) => `${i ? "L" : "M"}${x(t) + slot / 2},${y(v)}`).join(" ")} fill="none" stroke="var(--primary)" strokeOpacity={0.55} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
            </>
          )}
        </svg>
      )}
    </div>
  )
}
