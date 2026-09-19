import type { TableWidget as TableWidgetSpec } from "@/api/idp"
import { ResourceTable, rowKey } from "../ResourceTable"
import { FilterChips } from "./FilterChips"
import { useActiveFilters, useBound, usePageState } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

export function TableWidget({ widget }: { widget: TableWidgetSpec }) {
  const { value: query, missing } = useBound(widget.query)
  const { widgets, setWidget } = usePageState()
  const filters = useActiveFilters(widget.filterBy)
  const selected = widgets[widget.id]?.selectedRow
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
          selectable={widget.selectable}
          selectedKey={selected ? rowKey(selected) : undefined}
          onSelect={(row) => setWidget(widget.id, { selectedRow: row })}
          emptyText={filters.active.length ? "Nothing matches the active filters" : undefined}
        />
      )}
    </WidgetFrame>
  )
}
