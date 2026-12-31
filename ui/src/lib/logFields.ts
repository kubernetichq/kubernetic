import type { Where } from "@/api/idp"
import { matchesWhere } from "./where"

/** The JSON object a log line is, after the timestamp before it, if it is one. */
function jsonFields(line: string): Record<string, unknown> | undefined {
  const start = line.indexOf("{")
  if (start < 0) return undefined
  try {
    const value: unknown = JSON.parse(line.slice(start))
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

const LOGFMT = /(?:^|\s)([\w.-]+)=(?:"((?:[^"\\]|\\.)*)"|(\S*))/g

/** The pairs of a logfmt line (`level=info msg="Backup completed" backup=velero/nightly`), if it has a level or a message. */
function logfmtFields(line: string): Record<string, string> | undefined {
  const fields = Object.fromEntries([...line.matchAll(LOGFMT)].map((m) => [m[1], m[2]?.replace(/\\(.)/g, "$1") ?? m[3]]))
  return "level" in fields || "msg" in fields ? fields : undefined
}

/** `Kafka(streaming/events)`: the object a line in plain words is about, as Strimzi's operators write it. */
const OBJECT = /\b[A-Z][A-Za-z0-9]*\([\w.-]+\/[\w.-]+\)/

function objectField(line: string): Record<string, string> | undefined {
  const object = OBJECT.exec(line)?.[0]
  return object ? { object } : undefined
}

/** What a structured log line says by name, JSON or logfmt, or the `object` a line in plain words names. */
export function logFields(line: string): Record<string, unknown> | undefined {
  return jsonFields(line) ?? logfmtFields(line) ?? objectField(line)
}

/** The lines whose fields match the conditions; every line, with none. A line with no fields matches none. */
export function matchingLogLines(lines: string[], where: Where[] | undefined): string[] {
  if (!where?.length) return lines
  return lines.filter((l) => {
    const fields = logFields(l)
    return !!fields && matchesWhere(fields, where)
  })
}
