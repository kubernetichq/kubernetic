import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react"
import type { ClusterObject, TypeRef } from "@/api/types"
import { focusSelectedRow } from "@/components/molecules/tableFocus"
import { ResourceDetailSheet } from "./ResourceDetailSheet"
import { isClusterObject, paths } from "@/lib/routing"
import { rowKey } from "./ResourceTable"
import { useDrillPage } from "./widgets/drill"

/** The row a table (`source`) opened in the page's details panel. */
interface Opened {
  source: string
  type: Omit<TypeRef, "cluster">
  row: ClusterObject
  /**
   * `source` is a Page's table: on a Page, the panel's title drills in under
   * it (`/p/<page>/<source>/<name>`). Else (a tree's node, an object's table)
   * the title is the object's own page.
   */
  drills?: boolean
}

interface DetailsPanelValue {
  /** False where there is no panel to open into, or where we are already inside one. */
  enabled: boolean
  /** True for anything rendered inside the panel itself. */
  inPanel: boolean
  /** The selected row — still set once the panel is closed, so it stays marked. */
  opened?: Opened
  /** Whether the panel is showing it. */
  isOpen: boolean
  open: (o: Opened) => void
  /** Moves the selection without opening the panel (arrowing with it closed). */
  select: (o: Opened) => void
  /** Hides the panel, leaving the row selected. */
  close: () => void
  /** Drops the selection entirely. */
  clear: () => void
  /** A table reports its rows in display order, for prev/next. */
  setRows: (source: string, rows: ClusterObject[]) => void
}

const noop = () => {}
const NO_PANEL: DetailsPanelValue = { enabled: false, inPanel: false, isOpen: false, open: noop, select: noop, close: noop, clear: noop, setRows: noop }
const IN_PANEL: DetailsPanelValue = { ...NO_PANEL, inPanel: true }

const DetailsPanelContext = createContext<DetailsPanelValue>(NO_PANEL)

const sameRows = (a: ClusterObject[] | undefined, b: ClusterObject[]) => !!a && a.length === b.length && a.every((r, i) => r === b[i])

/**
 * One details panel per page, shared by every table with `rowClick: details`:
 * clicking a row in any of them swaps the content of the already-open panel.
 */
export function DetailsPanelProvider({ children }: { children: ReactNode }) {
  // A page rendered inside the panel (a Page preview, say) keeps using the one panel there is.
  const outer = useDetailsPanel()
  const [opened, setOpened] = useState<Opened>()
  const [isOpen, setIsOpen] = useState(false)
  const [rows, setRowsState] = useState<Record<string, ClusterObject[]>>({})
  const open = useCallback((o: Opened) => {
    setOpened(o)
    setIsOpen(true)
  }, [])
  const select = useCallback((o: Opened) => setOpened(o), [])
  // Closing from the panel itself leaves the keyboard on the row it was showing.
  const close = useCallback(() => {
    focusSelectedRow()
    setIsOpen(false)
  }, [])
  const clear = useCallback(() => {
    setOpened(undefined)
    setIsOpen(false)
  }, [])
  const setRows = useCallback((source: string, next: ClusterObject[]) => setRowsState((s) => (sameRows(s[source], next) ? s : { ...s, [source]: next })), [])
  const value = useMemo(
    () => ({ enabled: true, inPanel: false, opened, isOpen, open, select, close, clear, setRows }),
    [opened, isOpen, open, select, close, clear, setRows],
  )

  const list = opened ? (rows[opened.source] ?? []) : []
  const index = opened ? list.findIndex((r) => rowKey(r) === rowKey(opened.row)) : -1
  const go = (i: number) => opened && setOpened({ ...opened, row: list[i] })
  const nav =
    index >= 0
      ? { index, count: list.length, onPrev: index > 0 ? () => go(index - 1) : undefined, onNext: index < list.length - 1 ? () => go(index + 1) : undefined }
      : undefined

  // On a Page, the panel's title drills in under it, like the table's names; only through a table.
  const drillPage = useDrillPage()
  const objRef = isOpen && opened ? { ...opened.type, cluster: opened.row.$cluster, namespace: opened.row.metadata.namespace, name: opened.row.metadata.name } : undefined
  const pageHref = opened?.drills && objRef && drillPage && !isClusterObject(objRef) ? paths.drill(drillPage, opened.source, objRef) : undefined

  if (outer.inPanel) return <>{children}</>
  return (
    <DetailsPanelContext.Provider value={value}>
      {children}
      {/* Inside the panel, rows can't open another panel — there is only one. */}
      <DetailsPanelContext.Provider value={IN_PANEL}>
        <ResourceDetailSheet
          objRef={objRef}
          pageHref={pageHref}
          nav={nav}
          onClose={close}
        />
      </DetailsPanelContext.Provider>
    </DetailsPanelContext.Provider>
  )
}

export function useDetailsPanel() {
  return useContext(DetailsPanelContext)
}
