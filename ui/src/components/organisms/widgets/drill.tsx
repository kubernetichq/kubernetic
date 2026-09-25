import { createContext, useContext, useMemo, type ReactNode } from "react"
import type { ClusterObject } from "@/api/types"

/**
 * The Page whose tables drill in: a row's name opens the object under the
 * Page (`/p/<page>/<widget>/<name>`) instead of at its own URL, keeping the
 * way back. Unset (the default, and inside an object's detail) links go to
 * the object's own page. V opens a table full screen (`TABLE_KEY`).
 */
const DrillContext = createContext<{ page?: string; table?: string }>({})

/** `table`: the one table of the Page on show, full screen (`/p/<page>/<widget>`). */
export function DrillProvider({ page, table, children }: { page: string | undefined; table?: string; children: ReactNode }) {
  const value = useMemo(() => ({ page, table }), [page, table])
  return <DrillContext.Provider value={value}>{children}</DrillContext.Provider>
}

export function useDrillPage() {
  return useContext(DrillContext).page
}

/** The table shown full screen, if this is that screen. */
export function useDrillTable() {
  return useContext(DrillContext).table
}

// The table last focused or clicked on each Page: the one V opens full screen.
const current = new Map<string, string>()

export function noteCurrentTable(page: string, widget: string) {
  current.set(page, widget)
}

export function currentTable(page: string): string | undefined {
  return current.get(page)
}

export const TABLE_KEY = "v"

export interface RowRef {
  cluster: string
  namespace?: string
  name: string
}

// The rows each Page table last showed, in display order (searched, filtered,
// sorted), so an object drilled into steps through what the table showed.
const shown = new Map<string, RowRef[]>()

export function rememberRows(page: string, widget: string, rows: ClusterObject[]) {
  shown.set(`${page}/${widget}`, rows.map((o) => ({ cluster: o.$cluster, namespace: o.metadata.namespace, name: o.metadata.name })))
}

export function rememberedRows(page: string, widget: string): RowRef[] | undefined {
  return shown.get(`${page}/${widget}`)
}
