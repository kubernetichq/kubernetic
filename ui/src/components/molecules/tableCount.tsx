import { createContext, useCallback, useContext, useEffect, useState } from "react"
import { cn } from "@/lib/utils"

type Report = (count: number | undefined) => void

/**
 * How a table tells the title above it how many rows it has: a card's
 * (`WidgetFrame`), a list screen's top bar (`PageHeader`'s `count`). Null
 * where nothing above shows it, and the table says it itself.
 */
const TableCountContext = createContext<Report | null>(null)

export const TableCountProvider = TableCountContext.Provider

/** For a title: the count its table reports, and the `report` to provide it. */
export function useTableCount() {
  const [count, setCount] = useState<number>()
  const report = useCallback<Report>((n) => setCount(n), [])
  return { count, report }
}

/** For a table: reports `count` (undefined while it doesn't know) to the title above; false when there is none. */
export function useReportCount(count: number | undefined) {
  const report = useContext(TableCountContext)
  useEffect(() => {
    report?.(count)
  }, [report, count])
  useEffect(() => () => report?.(undefined), [report])
  return !!report
}

/** The count beside a title: small, gray, mono. */
export function TableCount({ count, className }: { count: number | undefined; className?: string }) {
  if (count === undefined) return null
  return <span className={cn("shrink-0 font-mono text-xs font-normal text-muted-foreground tabular-nums", className)}>{count}</span>
}
