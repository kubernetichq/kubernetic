import type { Intent } from "@/api/idp"

/** `2/3`, as `kubectl get` prints ready of wanted. Undefined for anything else. */
export function ratioOf(value: unknown): { ready: number; want: number } | undefined {
  const m = typeof value === "string" ? /^(\d+)\/(\d+)$/.exec(value) : null
  return m ? { ready: Number(m[1]), want: Number(m[2]) } : undefined
}

const UNIT = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, y: 365 * 86_400_000 }

/**
 * `14 (2m ago)`, as a pod's restarts are printed: the count, and the time of
 * the last, counted back from when it was printed (none while that isn't
 * known, or none is said). Undefined for anything else.
 */
export function countAgeOf(text: string, printedAt?: string): { count: number; at?: number } | undefined {
  const m = /^(\d+)(?: \(((?:\d+[smhdy])+) ago\))?$/.exec(text)
  if (!m) return undefined
  const from = printedAt ? Date.parse(printedAt) : NaN
  if (!m[2] || Number.isNaN(from)) return { count: Number(m[1]) }
  const ms = [...m[2].matchAll(/(\d+)([smhdy])/g)].reduce((sum, [, n, unit]) => sum + Number(n) * UNIT[unit as keyof typeof UNIT], 0)
  return { count: Number(m[1]), at: from - ms }
}

export type Tone = "critical" | "warning" | "neutral"

/** How what isn't ready reads: as the object's status does; quiet where it finished (a completed pod), else red once none is ready. */
export function toneOf(intent: Intent | undefined, ready: number): Tone {
  if (intent === "critical") return "critical"
  if (intent === "info" || intent === "neutral") return "neutral"
  return intent === "warning" || ready > 0 ? "warning" : "critical"
}

const WORST_FIRST: Record<Tone, number> = { critical: 0, warning: 1, neutral: 2 }

/**
 * What a ready ratio sorts by, as it is drawn rather than as it is written:
 * the least ready first (`0/2`, `1/3`, `2/3`), then those all ready, by how
 * many. Of one share, those of one size stay together (every `0/1`, then
 * every `0/2`), the worst first by the object's status (`intent`). None for
 * none wanted (`0/0`), nor for what is no ratio.
 */
export function ratioRank(value: unknown, intent?: Intent): number | undefined {
  const r = ratioOf(value)
  if (!r || (!r.ready && !r.want)) return undefined
  if (r.ready >= r.want) return 1 + r.ready
  // Each too little to outweigh the one before it.
  return r.ready / r.want + r.want * 1e-9 + WORST_FIRST[toneOf(intent, r.ready)] * 1e-10
}

/** Whether it isn't ready because it finished (a completed pod's `0/1`): nothing is wrong, so it goes under those that should be. */
export function ratioFinished(value: unknown, intent?: Intent): boolean {
  const r = ratioOf(value)
  return !!r && r.ready < r.want && intent === "info"
}
