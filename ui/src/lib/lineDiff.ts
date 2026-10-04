/**
 * The lines of `next` that `prev` doesn't have, each on its own: a value written in
 * two places marks those two lines, not what lies between them. Where lines were
 * only removed, the line that follows them.
 */
export function changedLines(prev: string[], next: string[]): number[] {
  // What both start and end with is unchanged; the diff is of the rest.
  let top = 0
  while (top < prev.length && top < next.length && prev[top] === next[top]) top++
  let a = prev.length
  let b = next.length
  while (a > top && b > top && prev[a - 1] === next[b - 1]) a--, b--
  const n = a - top
  const m = b - top
  // lcs[i][j]: the longest run of lines prev[top+i..] and next[top+j..] share, in order.
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = prev[top + i] === next[top + j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  }
  const changed = new Set<number>()
  let i = 0
  let j = 0
  while (i < n || j < m) {
    // One run of lines that differ: those added or rewritten, else, where lines
    // were only removed, the line now in their place.
    const start = j
    const removedFrom = i
    while ((i < n || j < m) && !(i < n && j < m && prev[top + i] === next[top + j])) {
      if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) changed.add(top + j++ + 1)
      else i++
    }
    if (j === start && i > removedFrom && next.length) changed.add(Math.min(top + j + 1, next.length))
    if (i < n && j < m) i++, j++
  }
  return [...changed].sort((x, y) => x - y)
}
