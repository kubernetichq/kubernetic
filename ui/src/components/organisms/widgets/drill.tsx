import { createContext, useContext, type ReactNode } from "react"
import type { ClusterObject } from "@/api/types"

/**
 * The Page whose tables drill in: a row's name opens the object under the
 * Page (`/p/<page>/<widget>/<name>`) instead of at its own URL, keeping the
 * way back. Unset (the default, and inside an object's detail) links go to
 * the object's own page.
 */
const DrillContext = createContext<string | undefined>(undefined)

export function DrillProvider({ page, children }: { page: string | undefined; children: ReactNode }) {
  return <DrillContext.Provider value={page}>{children}</DrillContext.Provider>
}

export function useDrillPage() {
  return useContext(DrillContext)
}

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
