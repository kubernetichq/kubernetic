import type { Intent } from "@/api/idp"

export interface ChartDatum {
  label: string
  value: number
  intent?: Intent
}

export type ColorMode = "intent" | "category" | "single"

const INTENT_VAR: Record<Intent, string> = {
  good: "var(--status-good)",
  warning: "var(--status-warning)",
  critical: "var(--status-critical)",
  info: "var(--status-info)",
  neutral: "var(--status-neutral)",
}

export const MAX_CATEGORIES = 8

/**
 * Categories are colored in the palette's fixed order by their position in the
 * label-sorted set, so a series keeps its color while its count changes. Beyond
 * eight, the tail folds into "Other".
 */
export function colorize(data: ChartDatum[], mode: ColorMode): (ChartDatum & { color: string })[] {
  if (mode === "intent") return data.map((d) => ({ ...d, color: INTENT_VAR[d.intent ?? "neutral"] }))
  if (mode === "single") return data.map((d) => ({ ...d, color: "var(--viz-1)" }))
  const sorted = [...data].sort((a, b) => a.label.localeCompare(b.label))
  const head = sorted.slice(0, MAX_CATEGORIES - (sorted.length > MAX_CATEGORIES ? 1 : 0))
  const tail = sorted.slice(head.length)
  const colored = head.map((d, i) => ({ ...d, color: `var(--viz-${i + 1})` }))
  if (tail.length) colored.push({ label: `Other (${tail.length})`, value: tail.reduce((n, d) => n + d.value, 0), color: "var(--status-neutral)" })
  return colored
}
