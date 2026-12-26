import type { Where } from "@/api/idp"
import { matchesWhere } from "./where"

/** The JSON object a log line is, after the timestamp before it, if it is one. */
export function logFields(line: string): Record<string, unknown> | undefined {
  const start = line.indexOf("{")
  if (start < 0) return undefined
  try {
    const value: unknown = JSON.parse(line.slice(start))
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** The lines whose JSON matches the conditions; every line, with none. A line that is no JSON matches none. */
export function matchingLogLines(lines: string[], where: Where[] | undefined): string[] {
  if (!where?.length) return lines
  return lines.filter((l) => {
    const fields = logFields(l)
    return !!fields && matchesWhere(fields, where)
  })
}
