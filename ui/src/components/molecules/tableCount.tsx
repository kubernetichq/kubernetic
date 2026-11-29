import { createContext, useCallback, useContext, useEffect, useState } from "react"
import { cn } from "@/lib/utils"

/** How many rows a table shows, and while the viewer filters them (a search, a column's values, a Page's filter), of how many. */
export interface RowCount {
  shown: number
  total?: number
}

type Report = (count: RowCount | undefined) => void

/**
 * How a table tells the title above it how many rows it has: a card's
 * (`WidgetFrame`), a list screen's top bar (`PageHeader`'s `count`). Null
 * where nothing above shows it, and the table says it itself.
 */
const TableCountContext = createContext<Report | null>(null)

export const TableCountProvider = TableCountContext.Provider

/** For a title: the count its table reports, and the `report` to provide it. */
export function useTableCount() {
  const [count, setCount] = useState<RowCount>()
  const report = useCallback<Report>((n) => setCount(n), [])
  return { count, report }
}

/** For a table: reports `shown` (undefined while it doesn't know) of `total` to the title above; false when there is none. */
export function useReportCount(shown: number | undefined, total?: number) {
  const report = useContext(TableCountContext)
  useEffect(() => {
    report?.(shown === undefined ? undefined : { shown, total })
  }, [report, shown, total])
  useEffect(() => () => report?.(undefined), [report])
  return !!report
}

/** The count beside a title: small, gray, mono; `shown/total` while a filter leaves fewer: never "x of y", which is an object's place among its rows (`RowSteps`), not how many. */
export function TableCount({ count, className }: { count: RowCount | undefined; className?: string }) {
  if (!count) return null
  return (
    <span className={cn("shrink-0 font-mono text-xs font-normal text-muted-foreground tabular-nums", className)}>
      {/* A filter that leaves every row changes nothing to say. */}
      {count.total === undefined || count.total === count.shown ? count.shown : `${count.shown}/${count.total}`}
    </span>
  )
}
