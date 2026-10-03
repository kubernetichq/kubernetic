import { Maximize2 } from "lucide-react"
import { useCallback, useMemo, useState } from "react"
import { Link } from "react-router"
import type { TableWidget as TableWidgetSpec } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import type { SelectReason } from "@/components/molecules/DataTable"
import { initialOption, TableFilters } from "@/components/molecules/TableFilters"
import { CreateResourceButton } from "../CreateResourceButton"
import { ResourceTable, rowKey } from "../ResourceTable"
import { isClusterObject, paths } from "@/lib/routing"
import { useDetailsPanel } from "../detailsPanel"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { noteCurrentTable, rememberRows, TABLE_KEY, useDrillPage, useDrillTable } from "./drill"
import { FilterChips } from "./FilterChips"
import { useActiveFilters, useBound, useBoundQuery, usePageState } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

export function TableWidget({ widget }: { widget: TableWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const { widgets, setWidget } = usePageState()
  const panel = useDetailsPanel()
  const filters = useActiveFilters(widget.filterBy)
  // The table's own filters: the option chosen in each, by the filter's id.
  const { value: own } = useBound(widget.filters)
  const [chosen, setChosen] = useState<Record<string, string | undefined>>({})
  const ownWhere = useMemo(() => (own ?? []).flatMap((f) => f.options.find((o) => o.label === (chosen[f.id] ?? initialOption(f)))?.where ?? []), [own, chosen])
  const where = useMemo(() => [...(query?.where ?? []), ...filters.where, ...ownWhere], [query?.where, filters.where, ownWhere])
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
  // On a Page, the table can open full screen, unless that is where it is.
  const fullScreen = useDrillTable() === widget.id
  const expand = drillPage && !fullScreen ? paths.pageTable(drillPage, widget.id) : undefined
  const header =
    filters.active.length || (widget.create && !missing.length) || expand ? (
      <div className="flex items-center gap-2">
        {filters.active.length > 0 && <FilterChips active={filters.active} onClear={filters.clear} />}
        {widget.create && !missing.length && <CreateResourceButton list={query} namespace={query.namespace} />}
        {expand && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Open the table full screen" asChild>
                <Link to={expand}>
                  <Maximize2 />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent shortcut={TABLE_KEY.toUpperCase()}>Open the table full screen</TooltipContent>
          </Tooltip>
        )}
      </div>
    ) : undefined
  // The table last focused or clicked is the one V opens.
  const note = drillPage ? () => noteCurrentTable(drillPage, widget.id) : undefined
  return (
    <div className="contents" onFocus={note} onPointerDown={note}>
    <WidgetFrame title={widget.title} description={widget.description} actions={header}>
      {missing.length ? (
        <WaitingForInput missing={missing} />
      ) : (
        <ResourceTable
          query={query}
          where={where}
          filters={own?.length ? <TableFilters filters={own} chosen={chosen} onChoose={(id, option) => setChosen((c) => ({ ...c, [id]: option }))} /> : undefined}
          columns={widget.columns}
          actions={actions}
          allowEdit={actions.includes("edit")}
          allowDelete={actions.includes("delete")}
          pageSize={widget.pageSize ?? 10}
          search={widget.search}
          selectable={widget.rowClick === "details" ? details : !!widget.rowClick}
          selectedKey={selected ? rowKey(selected) : undefined}
          detailsOpen={details && panel.isOpen && !!selected}
          onCloseDetails={details ? panel.close : undefined}
          onSelect={onSelect}
          onRowsChange={details || drillPage ? onRowsChange : undefined}
          objectHref={objectHref}
          emptyText={filters.active.length || ownWhere.length ? "Nothing matches the active filters" : undefined}
        />
      )}
    </WidgetFrame>
    </div>
  )
}
