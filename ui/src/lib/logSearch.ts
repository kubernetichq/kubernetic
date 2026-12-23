/** What a log's search box looks for: its text as typed, whatever the case. None while it is blank. */
export function logSearch(query: string): RegExp | undefined {
  // Captured, so `splitMatches` keeps what matched.
  return query.trim() ? new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i") : undefined
}

/** `text` cut around what `search` finds in it: every odd part is a match. */
export const splitMatches = (text: string, search: RegExp): string[] => text.split(search)

/** Where the line that was at `index` is now: the nearest one of the same text, if it is still there. */
export function nearestLine(lines: string[], index: number, text: string): number | undefined {
  for (let d = 0; d <= Math.max(index, lines.length - 1 - index); d++) {
    if (lines[index - d] === text) return index - d
    if (lines[index + d] === text) return index + d
  }
}
