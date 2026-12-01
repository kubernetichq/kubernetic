import { useCallback, useMemo } from "react"
import type { TableWidget as TableWidgetSpec } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import type { SelectReason } from "@/components/molecules/DataTable"
import { CreateResourceButton } from "../CreateResourceButton"
import { ResourceTable, rowKey } from "../ResourceTable"
import { isClusterObject, paths } from "@/lib/routing"
import { useDetailsPanel, usePanelRow, usePanelShowing } from "../detailsPanel"
import { hoverTable, rememberRows, TABLE_KEY, useDrillPage, useDrillTable, useDrillTableActions } from "./drill"
import { useActiveFilters, useBoundQuery, usePageState } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

export function TableWidget({ widget }: { widget: TableWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const { widgets, setWidget } = usePageState()
  const panel = useDetailsPanel()
  const filters = useActiveFilters(widget.filterBy)
  // `details` opens the page's shared panel; the row is not published for other widgets.
  // Inside the panel there is nothing left to open into, so those rows stop being selectable.
  const details = widget.rowClick === "details" && panel.enabled
  // Only this table's own row: the panel opening from another table renders this one not at all.
  const panelRow = usePanelRow(widget.id)
  const showing = usePanelShowing(widget.id)
  const selected = details ? panelRow : widgets[widget.id]?.selectedRow
  const onSelect = (row: ClusterObject | undefined, reason: SelectReason) => {
    if (!details) return setWidget(widget.id, { selectedRow: row })
    if (!row) return panel.clear()
    const next = { source: widget.id, type: { group: query.group, version: query.version, resource: query.resource }, row, drills: true }
    // Arrowing with the panel closed moves the selection without reopening it.
    if (reason === "browse" && !panel.isOpen()) panel.select(next)
    else panel.open(next)
  }
  const { setRows } = panel
  // On a Page, a row's name drills in under it; a `Cluster` still opens its explorer.
  const drillPage = useDrillPage()
  const objectHref = useMemo(() => {
    if (!drillPage) return undefined
    return (o: ClusterObject) => {
      const ref = { cluster: o.$cluster, group: query.group, version: query.version, resource: query.resource, namespace: o.metadata.namespace, name: o.metadata.name }
      return isClusterObject(ref) ? paths.object(ref) : paths.drill(drillPage, widget.id, ref)
    }
  }, [drillPage, widget.id, query.group, query.version, query.resource])
  const onRowsChange = useCallback(
    (rows: ClusterObject[]) => {
      if (details) setRows(widget.id, rows)
      if (drillPage) rememberRows(drillPage, widget.id, rows)
    },
    [details, setRows, drillPage, widget.id],
  )
  const actions = widget.actions ?? []
  // On a Page, the table's title opens it full screen, unless that is where it is.
  const fullScreen = useDrillTable() === widget.id
  const titleLink =
    drillPage && !fullScreen ? { to: paths.pageTable(drillPage, widget.id), label: "Open the table full screen", shortcut: TABLE_KEY.toUpperCase() } : undefined
  const drillActions = useDrillTableActions()
  // The table under the pointer is the one V opens.
  const hover = drillPage ? (over: boolean) => () => hoverTable(drillPage, widget.id, over) : undefined
  const table = missing.length ? (
        <WaitingForInput missing={missing} />
      ) : (
        <ResourceTable
          query={query}
          where={query.where}
          filterWhere={filters.where}
          columns={widget.columns}
          actions={actions}
          allowEdit={actions.includes("edit")}
          allowDelete={actions.includes("delete")}
          pageSize={widget.pageSize ?? 10}
          fill={fullScreen}
          groupBy={widget.groupBy}
          search={widget.search}
          selectable={widget.rowClick === "details" ? details : !!widget.rowClick}
          selectedKey={selected ? rowKey(selected) : undefined}
          detailsOpen={details && showing}
          onCloseDetails={details ? panel.close : undefined}
          onSelect={onSelect}
          // A selected row that isn't the panel's is the page's, whose templates read it whole.
          needsObjects={!!widget.rowClick && !details}
          onRowsChange={details || drillPage ? onRowsChange : undefined}
          objectHref={objectHref}
          pageFilters={filters.active}
          onClearPageFilter={filters.clear}
          pageFiltersChanged={filters.changed}
          onResetPageFilters={filters.reset}
          emptyText={filters.active.length ? "Nothing matches the active filters" : undefined}
          // Full screen, the screen's own (the switch to the card's trend) go beside the table's filters.
          toolbar={fullScreen ? drillActions : undefined}
        />
      )
  // Full screen, the table is the screen, as a type's list is: no card around it. Its title and count are the
  // top bar's (`PageTablePage`), and "New" is there too.
  if (fullScreen) return table
  return (
    <div className="contents" onPointerEnter={hover?.(true)} onPointerLeave={hover?.(false)}>
      <WidgetFrame
        flush
        title={widget.title}
        description={widget.description}
        titleLink={titleLink}
        actions={widget.create && !missing.length ? <CreateResourceButton list={query} namespace={query.namespace} /> : undefined}
      >
        {table}
      </WidgetFrame>
    </div>
  )
}
