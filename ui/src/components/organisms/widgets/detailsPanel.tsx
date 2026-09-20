import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react"
import type { ClusterObject, TypeRef } from "@/api/types"
import { focusSelectedRow } from "@/components/molecules/tableFocus"
import { ResourceDetailSheet } from "../ResourceDetailSheet"
import { rowKey } from "../ResourceTable"

/** The row a table (`source`) opened in the page's details panel. */
interface Opened {
  source: string
  type: Omit<TypeRef, "cluster">
  row: ClusterObject
}

interface DetailsPanelValue {
  opened?: Opened
  open: (o: Opened) => void
  close: () => void
  /** A table reports its rows in display order, for prev/next. */
  setRows: (source: string, rows: ClusterObject[]) => void
}

const DetailsPanelContext = createContext<DetailsPanelValue>({ open: () => {}, close: () => {}, setRows: () => {} })

const sameRows = (a: ClusterObject[] | undefined, b: ClusterObject[]) => !!a && a.length === b.length && a.every((r, i) => r === b[i])

/**
 * One details panel per page, shared by every table with `rowClick: details`:
 * clicking a row in any of them swaps the content of the already-open panel.
 */
export function DetailsPanelProvider({ children }: { children: ReactNode }) {
  const [opened, setOpened] = useState<Opened>()
  const [rows, setRowsState] = useState<Record<string, ClusterObject[]>>({})
  // Closing from the panel itself leaves the keyboard on the row it was showing.
  const close = useCallback(() => {
    focusSelectedRow()
    setOpened(undefined)
  }, [])
  const setRows = useCallback((source: string, next: ClusterObject[]) => setRowsState((s) => (sameRows(s[source], next) ? s : { ...s, [source]: next })), [])
  const value = useMemo(() => ({ opened, open: setOpened, close, setRows }), [opened, close, setRows])

  const list = opened ? (rows[opened.source] ?? []) : []
  const index = opened ? list.findIndex((r) => rowKey(r) === rowKey(opened.row)) : -1
  const go = (i: number) => opened && setOpened({ ...opened, row: list[i] })
  const nav =
    index >= 0
      ? { index, count: list.length, onPrev: index > 0 ? () => go(index - 1) : undefined, onNext: index < list.length - 1 ? () => go(index + 1) : undefined }
      : undefined

  return (
    <DetailsPanelContext.Provider value={value}>
      {children}
      <ResourceDetailSheet
        objRef={opened && { ...opened.type, cluster: opened.row.$cluster, namespace: opened.row.metadata.namespace, name: opened.row.metadata.name }}
        nav={nav}
        onClose={close}
      />
    </DetailsPanelContext.Provider>
  )
}

export function useDetailsPanel() {
  return useContext(DetailsPanelContext)
}
