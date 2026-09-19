import type { TableWidget as TableWidgetSpec } from "@/api/idp"
import { ResourceTable, rowKey } from "../ResourceTable"
import { useBound, usePageState } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

export function TableWidget({ widget }: { widget: TableWidgetSpec }) {
  const { value: query, missing } = useBound(widget.query)
  const { widgets, setWidget } = usePageState()
  const selected = widgets[widget.id]?.selectedRow
  return (
    <WidgetFrame title={widget.title} description={widget.description}>
      {missing.length ? (
        <WaitingForInput missing={missing} />
      ) : (
        <ResourceTable
          query={query}
          where={query.where}
          columns={widget.columns}
          actions={widget.actions ?? []}
          allowDelete={false}
          pageSize={widget.pageSize ?? 10}
          search={widget.search}
          selectable={widget.selectable}
          selectedKey={selected ? rowKey(selected) : undefined}
          onSelect={(row) => setWidget(widget.id, { selectedRow: row })}
        />
      )}
    </WidgetFrame>
  )
}
