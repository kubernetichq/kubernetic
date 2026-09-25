import { formatTime, formatValue } from "@/lib/timeseries"
import { useWidth } from "./TimeseriesCard"

const GAP = 2

/**
 * A stat's history, drawn faintly along the bottom of its card, behind the
 * number: one bar per step from zero, or an area. Each bar tells its time and
 * value on hover. `start` and `end` are the first and last step (seconds).
 */
export function StatTrend({ label, points, start, end, step, style = "area" }: { label: string; points: [number, number][]; start: number; end: number; step: number; style?: "area" | "bars" }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const height = 48
  const slots = Math.max(1, (end - start) / step + 1)
  const slot = width / slots
  const max = Math.max(1, ...points.map(([, v]) => v))
  const x = (t: number) => ((t - start) / step) * slot
  const y = (v: number) => height - (v / max) * (height - 4)
  const values = points.map(([, v]) => v)
  const summary = points.length ? `${label}: ${formatValue(Math.min(...values), "number")} to ${formatValue(Math.max(...values), "number")} over this time range` : undefined

  return (
    <div ref={ref} className="pointer-events-none absolute inset-x-0 bottom-0 h-12 overflow-hidden rounded-b-xl">
      {width > 0 && points.length > 0 && (
        <svg width={width} height={height} role="img" aria-label={summary} className="pointer-events-auto block">
          {style === "bars" ? (
            points.map(([t, v]) => {
              const w = Math.max(1, slot - GAP)
              return (
                <g key={t}>
                  <title>{`${formatTime(t)}: ${formatValue(v, "number")}`}</title>
                  {/* The whole slot answers hover, not only the bar. */}
                  <rect x={x(t)} y={0} width={slot} height={height} fill="transparent" />
                  {v > 0 && <rect x={x(t) + GAP / 2} y={y(v)} width={w} height={height - y(v)} rx={Math.min(2, w / 2)} fill="var(--viz-1)" opacity={0.18} />}
                </g>
              )
            })
          ) : (
            <>
              <title>{summary}</title>
              <path d={`M${x(points[0][0]) + slot / 2},${height} ${points.map(([t, v]) => `L${x(t) + slot / 2},${y(v)}`).join(" ")} L${x(points.at(-1)![0]) + slot / 2},${height}Z`} fill="var(--viz-1)" opacity={0.12} />
              <path d={points.map(([t, v], i) => `${i ? "L" : "M"}${x(t) + slot / 2},${y(v)}`).join(" ")} fill="none" stroke="var(--viz-1)" strokeOpacity={0.4} strokeWidth={1.5} />
            </>
          )}
        </svg>
      )}
    </div>
  )
}
