import { useId, type CSSProperties } from "react"
import { formatValue, type SeriesUnit } from "@/lib/timeseries"
import { useWidth } from "./TimeseriesCard"

/** How many steps off the range's edge a first or last point may be and still take it. */
const SNAP = 2
const HEIGHT = 48

export interface ChartTrendLayer {
  label: string
  /** The group's color in the chart. */
  color: string
  points: [number, number][]
  /** As the chart mutes groups other than the selected one. */
  style?: CSSProperties
}

/**
 * A chart's groups over time, drawn along the bottom of its card, behind it,
 * as `StatTrend` draws a stat's: one area a group, stacked in the order
 * given, each in its color fading into the card. Each tells its range of
 * values on hover. `start` and `end` are the first and last step (seconds);
 * a first or last point within `SNAP` steps of them is the edge.
 */
export function ChartTrend({ layers, start, end, step, unit = "number" }: { layers: ChartTrendLayer[]; start: number; end: number; step: number; unit?: SeriesUnit }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  // Safe in `url(#…)`, which React's ids (`:r1:`, `«r1»`) aren't everywhere.
  const id = `ctrend${useId().replace(/[^\w-]/g, "")}`
  const times = [...new Set(layers.flatMap((l) => l.points.map(([t]) => t)))].sort((a, b) => a - b)
  const first = times[0]
  const last = times.at(-1)
  const from = first !== undefined && Math.abs(first - start) <= SNAP * step ? first : start
  const to = last !== undefined && Math.abs(last - end) <= SNAP * step ? last : end
  const values = layers.map((l) => new Map(l.points))
  // Each layer's top at each time: the layers below it, plus its own.
  const tops = values.map((_, i) => times.map((t) => values.slice(0, i + 1).reduce((n, v) => n + (v.get(t) ?? 0), 0)))
  const max = Math.max(0, ...(tops.at(-1) ?? [])) || 1
  const x = (t: number) => (to > from ? ((t - from) / (to - from)) * width : 0)
  const y = (v: number) => HEIGHT - (v / max) * (HEIGHT - 4)
  // One time alone is a level line across.
  const xs = times.length === 1 ? [0, width] : times.map(x)
  const at = (row: number[]) => (times.length === 1 ? [row[0], row[0]] : row)

  return (
    <div ref={ref} className="pointer-events-none absolute inset-x-0 bottom-0 h-12 overflow-hidden rounded-b-xl">
      {width > 0 && times.length > 0 && (
        <svg width={width} height={HEIGHT} className="pointer-events-auto block">
          <defs>
            {layers.map((l, i) => (
              <linearGradient key={l.label} id={`${id}-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={l.color} stopOpacity={0.22} />
                <stop offset="100%" stopColor={l.color} stopOpacity={0.06} />
              </linearGradient>
            ))}
          </defs>
          {layers.map((l, i) => {
            const top = at(tops[i]).map((v, j) => [xs[j], y(v)])
            const bottom = (i ? at(tops[i - 1]) : at(times.map(() => 0))).map((v, j) => [xs[j], y(v)]).reverse()
            const own = l.points.map(([, v]) => v)
            const summary = own.length ? `${l.label}: ${formatValue(Math.min(...own), unit)} to ${formatValue(Math.max(...own), unit)} over this time range` : l.label
            return (
              <g key={l.label} style={l.style} className="transition-[opacity,filter]">
                <title>{summary}</title>
                <path d={`M${[...top, ...bottom].map(([px, py]) => `${px},${py}`).join(" L")}Z`} fill={`url(#${id}-${i})`} />
                <path d={top.map(([px, py], j) => `${j ? "L" : "M"}${px},${py}`).join(" ")} fill="none" stroke={l.color} strokeOpacity={0.6} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}
