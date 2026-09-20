import { useCallback } from "react"
import type { TableWidget as TableWidgetSpec } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import type { SelectReason } from "@/components/molecules/DataTable"
import { ResourceTable, rowKey } from "../ResourceTable"
import { useDetailsPanel } from "../detailsPanel"
import { FilterChips } from "./FilterChips"
import { useActiveFilters, useBound, usePageState } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

export function TableWidget({ widget }: { widget: TableWidgetSpec }) {
  const { value: query, missing } = useBound(widget.query)
  const { widgets, setWidget } = usePageState()
  const panel = useDetailsPanel()
  const filters = useActiveFilters(widget.filterBy)
  // `details` opens the page's shared panel; the row is not published for other widgets.
  // Inside the panel there is nothing left to open into, so those rows stop being selectable.
  const details = widget.rowClick === "details" && panel.enabled
  const selected = details ? (panel.opened?.source === widget.id ? panel.opened.row : undefined) : widgets[widget.id]?.selectedRow
  const onSelect = (row: ClusterObject | undefined, reason: SelectReason) => {
    if (!details) return setWidget(widget.id, { selectedRow: row })
    if (!row) return panel.clear()
    const next = { source: widget.id, type: { group: query.group, version: query.version, resource: query.resource }, row }
    // Arrowing with the panel closed moves the selection without reopening it.
    if (reason === "browse" && !panel.isOpen) panel.select(next)
    else panel.open(next)
  }
  const { setRows } = panel
  const onRowsChange = useCallback((rows: ClusterObject[]) => setRows(widget.id, rows), [setRows, widget.id])
  return (
    <WidgetFrame title={widget.title} description={widget.description} actions={filters.active.length ? <FilterChips active={filters.active} onClear={filters.clear} /> : undefined}>
      {missing.length ? (
        <WaitingForInput missing={missing} />
      ) : (
        <ResourceTable
          query={query}
          where={[...(query.where ?? []), ...filters.where]}
          columns={widget.columns}
          actions={widget.actions ?? []}
          allowDelete={false}
          pageSize={widget.pageSize ?? 10}
          search={widget.search}
          selectable={widget.rowClick === "details" ? details : !!widget.rowClick}
          selectedKey={selected ? rowKey(selected) : undefined}
          detailsOpen={details && panel.isOpen && !!selected}
          onCloseDetails={details ? panel.close : undefined}
          onSelect={onSelect}
          onRowsChange={details ? onRowsChange : undefined}
          emptyText={filters.active.length ? "Nothing matches the active filters" : undefined}
        />
      )}
    </WidgetFrame>
  )
}
