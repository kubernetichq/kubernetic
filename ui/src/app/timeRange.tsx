import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"

/** A window of time metrics are looked at over, ending now. */
export interface TimeRange {
  key: string
  label: string
  seconds: number
}

export const TIME_RANGES: TimeRange[] = [
  { key: "15m", label: "Last 15 minutes", seconds: 15 * 60 },
  { key: "1h", label: "Last hour", seconds: 3600 },
  { key: "3h", label: "Last 3 hours", seconds: 3 * 3600 },
  { key: "6h", label: "Last 6 hours", seconds: 6 * 3600 },
  { key: "12h", label: "Last 12 hours", seconds: 12 * 3600 },
  { key: "24h", label: "Last 24 hours", seconds: 24 * 3600 },
  { key: "2d", label: "Last 2 days", seconds: 2 * 86400 },
  { key: "7d", label: "Last 7 days", seconds: 7 * 86400 },
  { key: "30d", label: "Last 30 days", seconds: 30 * 86400 },
]

export const DEFAULT_TIME_RANGE = TIME_RANGES[1]

interface TimeRangeState {
  range: TimeRange
  setRange: (key: string) => void
  /** How many things on screen read the range: the top bar's picker opens while any does. */
  users: number
  use: () => () => void
}

const STORAGE_KEY = "idp.timeRange"

function stored(): TimeRange {
  try {
    return TIME_RANGES.find((r) => r.key === localStorage.getItem(STORAGE_KEY)) ?? DEFAULT_TIME_RANGE
  } catch {
    return DEFAULT_TIME_RANGE
  }
}

const TimeRangeContext = createContext<TimeRangeState>({ range: DEFAULT_TIME_RANGE, setRange: () => {}, users: 0, use: () => () => {} })

/**
 * The time range metrics are looked at over, picked in the top bar beside the
 * scope and remembered in this browser, like it. As with a scope picker the
 * screen doesn't use, it is inert while nothing on screen reads it
 * (`useTimeRange`).
 */
export function TimeRangeProvider({ initial, children }: { initial?: string; children: ReactNode }) {
  const [range, setRangeState] = useState<TimeRange>(() => TIME_RANGES.find((r) => r.key === initial) ?? stored())
  const [users, setUsers] = useState(0)
  const setRange = useCallback((key: string) => {
    const next = TIME_RANGES.find((r) => r.key === key)
    if (!next) return
    setRangeState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next.key)
    } catch {
      // Storage unavailable: the pick lasts for this session only.
    }
  }, [])
  const use = useCallback(() => {
    setUsers((n) => n + 1)
    return () => setUsers((n) => n - 1)
  }, [])
  const value = useMemo(() => ({ range, setRange, users, use }), [range, setRange, users, use])
  return <TimeRangeContext.Provider value={value}>{children}</TimeRangeContext.Provider>
}

/** The time range, for something that shows metrics over it: while mounted, the top bar's picker opens. */
export function useTimeRange(): TimeRange {
  const { range, use } = useContext(TimeRangeContext)
  useEffect(() => use(), [use])
  return range
}

/** For the picker: the range, whether anything on screen reads it, and a pick. */
export function useTimeRangeControls() {
  const { range, setRange, users } = useContext(TimeRangeContext)
  return { range, setRange, used: users > 0 }
}
