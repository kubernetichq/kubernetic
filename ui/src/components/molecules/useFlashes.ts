import { useCallback, useMemo, useRef } from "react"

/** A row that just changed, which is lit whole, and what did: these columns (by `id`), or all of it, which is new. */
export interface Flash {
  at: number
  columns?: ReadonlySet<string>
}

/** More rows than this changing within a second say it's the whole that moves: none is pointed out. */
const MAX_ROWS = 8

/** How long after the change a row rendered anew (scrolled back to) still shows it. */
export const FLASH_MS = 1600

/**
 * Tells a table which of its rows to flash once (`DataTable`'s `flashOf`):
 * those a `value` of which is another than a moment ago, and those
 * that weren't there, where `isNew` says so. Nothing is at first, nor as
 * `of`, what is listed, becomes another. A value that wasn't there before is
 * one that arrived, not a change. Rows that are the same object are skipped,
 * so a change in a long list costs that row alone.
 */
export function useFlashes<T extends object>(rows: T[] | undefined, of: string, getRowId: (row: T) => string, isNew: (row: T) => boolean, values: { id: string; value: (row: T) => string }[]): (row: T) => Flash | undefined {
  const last = useRef<{ of: string; rows: T[]; byId: Map<string, T> }>(undefined)
  const recent = useRef<number[]>([])
  const flashes = useRef(new WeakMap<T, Flash>())
  useMemo(() => {
    const before = last.current
    if (!rows || before?.rows === rows) return
    last.current = { of, rows, byId: new Map(rows.map((r) => [getRowId(r), r])) }
    if (before?.of !== of) return
    const at = Date.now()
    const changed: [T, Flash][] = []
    for (const row of rows) {
      const old = before.byId.get(getRowId(row))
      if (old === row) continue
      if (!old) {
        if (isNew(row)) changed.push([row, { at }])
        continue
      }
      const columns = new Set(values.flatMap((v) => (v.value(old) && v.value(old) !== v.value(row) ? [v.id] : [])))
      if (columns.size) changed.push([row, { at, columns }])
      // Changed again in something else: what flashes goes on.
      else if (flashes.current.has(old)) flashes.current.set(row, flashes.current.get(old)!)
    }
    recent.current = [...recent.current.filter((t) => at - t < 1000), ...changed.map(() => at)]
    if (recent.current.length <= MAX_ROWS) for (const [row, flash] of changed) flashes.current.set(row, flash)
    // What it reads of a row is asked only as the rows change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, of])
  return useCallback((row: T) => {
    const flash = flashes.current.get(row)
    return flash && Date.now() - flash.at < FLASH_MS ? flash : undefined
  }, [])
}
