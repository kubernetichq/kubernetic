/** Whether `line` is JSON, alone or after what comes before it (a timestamp). */
function holdsJson(line: string): boolean {
  const start = line.indexOf("{")
  if (start < 0) return false
  try {
    JSON.parse(line.slice(start))
    return true
  } catch {
    return false
  }
}

/**
 * A log line as it is read: the line breaks a JSON one escapes (a stack trace
 * in a field) are made real, and the tabs with them. Only in JSON, where `\n`
 * can be nothing else (a backslash of its own is `\\`): any other line stays
 * as written.
 */
export function readableLine(line: string): string {
  if (!line.includes("\\n") || !holdsJson(line)) return line
  // Every escape is matched, so the second half of a `\\` never starts one.
  const text = line.replace(/\\(?:r\\n|[^])/g, (esc) => (esc === "\\n" || esc === "\\r\\n" ? "\n" : esc === "\\t" ? "\t" : esc))
  return text.includes("\n") ? text : line
}
