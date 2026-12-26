// Scales, ticks and value formats for time series charts.

import { formatBytes, formatCores } from "./quantity"

/** How a series' values read: cores, bytes, bytes a second, a ratio (0–1) shown as percent, or a plain number. */
export type SeriesUnit = "cpu" | "bytes" | "bytesPerSecond" | "seconds" | "ratio" | "number"

/**
 * A share (0–1) as a percent kept to its nines: as many decimals as tell it
 * from 100% (99.95%, 99.999%; at least one, at most four), rounded down so
 * what isn't whole never reads as 100%.
 */
export function formatShare(v: number): string {
  if (v >= 1) return "100%"
  if (v <= 0) return "0%"
  // Its nines (99.95% has 3.3, so 4), past float noise: two are in the percent's whole part.
  const nines = Math.ceil(Number((-Math.log10(1 - v)).toFixed(6)))
  const decimals = Math.min(4, Math.max(1, nines - 2))
  const scale = 10 ** decimals
  return `${(Math.floor(v * 100 * scale + 1e-6) / scale).toFixed(decimals)}%`
}

/** A duration in seconds, in the unit that reads best: 350 ms, 2.4 s, 3.5 min, 1.2 h, 2.5 d. */
function formatSeconds(v: number): string {
  const n = (x: number) => Number(x.toPrecision(x < 10 ? 2 : 3)).toLocaleString()
  const a = Math.abs(v)
  if (a > 0 && a < 1) return `${n(v * 1000)} ms`
  if (a < 60) return `${n(v)} s`
  if (a < 3600) return `${n(v / 60)} min`
  if (a < 2 * 86_400) return `${n(v / 3600)} h`
  return `${n(v / 86_400)} d`
}

export function formatValue(v: number, unit: SeriesUnit): string {
  switch (unit) {
    case "cpu":
      return formatCores(v)
    case "bytes":
      return formatBytes(v)
    case "bytesPerSecond":
      return `${formatBytes(v)}/s`
    case "seconds":
      return formatSeconds(v)
    case "ratio": {
      const pct = v * 100
      return `${Number(pct.toFixed(pct !== 0 && Math.abs(pct) < 10 ? 1 : 0))}%`
    }
    default:
      return Number(v.toPrecision(3)).toLocaleString()
  }
}

/** A step of 1, 2, 2.5 or 5 times a power of `base`'s decades, at least `raw`. */
function niceStep(raw: number): number {
  if (!(raw > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(raw))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
}

/**
 * Round ticks from zero past `max`, about `count` of them: bytes step in a
 * binary unit (256 MiB, not 268 MB), and durations in minutes, hours or days,
 * so their labels come out whole; ratios never pass 100% unless the data does.
 */
export function yTicks(max: number, unit: SeriesUnit, count = 4): number[] {
  if (!(max > 0)) max = unit === "ratio" ? 1 : 1
  let step: number
  if (unit === "bytes" || unit === "bytesPerSecond") {
    const k = Math.max(0, Math.floor(Math.log(max) / Math.log(1024)))
    const u = 1024 ** k
    step = niceStep(max / u / count) * u
  } else if (unit === "seconds") {
    const u = [86_400, 3600, 60].find((s) => max >= 2 * s) ?? 1
    step = niceStep(max / u / count) * u
  } else {
    step = niceStep(max / count)
  }
  const ticks: number[] = []
  for (let t = 0; t < max + step * 0.999 && ticks.length < 12; t += step) ticks.push(t)
  return ticks
}

const MIN = 60
const HOUR = 3600
const TIME_STEPS = [MIN, 5 * MIN, 10 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, 24 * HOUR, 2 * 24 * HOUR, 5 * 24 * HOUR]

/** Times (Unix seconds) on round local minutes or hours, about `count` across `start`–`end`. */
export function xTicks(start: number, end: number, count = 6): number[] {
  const step = TIME_STEPS.find((s) => (end - start) / s <= count) ?? TIME_STEPS[TIME_STEPS.length - 1]
  // Aligned in local time, so hours and days fall where a clock puts them.
  const offset = new Date(start * 1000).getTimezoneOffset() * 60
  const first = Math.ceil((start - offset) / step) * step + offset
  const out: number[] = []
  for (let t = first; t <= end; t += step) out.push(t)
  return out
}

/** A tick's label: the time of day, with the date when the range spans days. */
export function formatTick(t: number, spanSeconds: number): string {
  const d = new Date(t * 1000)
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  if (spanSeconds <= 24 * HOUR) return time
  return d.getHours() === 0 && d.getMinutes() === 0 ? d.toLocaleDateString([], { month: "short", day: "numeric" }) : `${d.toLocaleDateString([], { weekday: "short" })} ${time}`
}

/** A moment, in full: in tooltips and the table view. */
export const formatTime = (t: number) => new Date(t * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })

/** The step for a range: about `points` of them, on a round number of seconds, never below `min`. */
export function stepFor(rangeSeconds: number, points = 300, min = 15): number {
  const raw = rangeSeconds / points
  return [15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400].find((s) => s >= raw && s >= min) ?? 86400
}
