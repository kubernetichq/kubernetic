import { createContext, useContext, useMemo, type ReactNode } from "react"
import type { ClusterObject } from "@/api/types"
import { rowRefOf, type RowRef } from "@/lib/listRows"

export type { RowRef }

/**
 * The Page whose tables drill in: a row's name opens the object under the
 * Page (`/p/<page>/<widget>/<name>`) instead of at its own URL, keeping the
 * way back. Unset (the default, and inside an object's detail) links go to
 * the object's own page. V opens a table full screen (`TABLE_KEY`).
 */
const DrillContext = createContext<{ page?: string; table?: string; tableActions?: ReactNode }>({})

/**
 * `table`: the one table of the Page on show, full screen (`/p/<page>/<widget>`),
 * with `tableActions` in its header (the switch to its card's trend).
 */
export function DrillProvider({ page, table, tableActions, children }: { page: string | undefined; table?: string; tableActions?: ReactNode; children: ReactNode }) {
  const value = useMemo(() => ({ page, table, tableActions }), [page, table, tableActions])
  return <DrillContext.Provider value={value}>{children}</DrillContext.Provider>
}

export function useDrillPage() {
  return useContext(DrillContext).page
}

/** The table shown full screen, if this is that screen. */
export function useDrillTable() {
  return useContext(DrillContext).table
}

/** What the full-screen table's header carries besides its own. */
export function useDrillTableActions() {
  return useContext(DrillContext).tableActions
}

// The table under the pointer on each Page: the one V opens full screen.
const hovered = new Map<string, string>()

export function hoverTable(page: string, widget: string, over: boolean) {
  if (over) hovered.set(page, widget)
  else if (hovered.get(page) === widget) hovered.delete(page)
}

export function hoveredTable(page: string): string | undefined {
  return hovered.get(page)
}

export const TABLE_KEY = "v"

// The rows each Page table last showed, in display order (searched, filtered,
// sorted), so an object drilled into steps through what the table showed.
const shown = new Map<string, RowRef[]>()

export function rememberRows(page: string, widget: string, rows: ClusterObject[]) {
  shown.set(`${page}/${widget}`, rows.map(rowRefOf))
}

export function rememberedRows(page: string, widget: string): RowRef[] | undefined {
  return shown.get(`${page}/${widget}`)
}
