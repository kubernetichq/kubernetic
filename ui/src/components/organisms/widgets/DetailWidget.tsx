import type { Column, DetailWidget as DetailWidgetSpec } from "@/api/idp"
import { DEFAULT_CLUSTER } from "@/api/idp"
import type { ClusterObject, K8sObject } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { DataTable, type DataColumn } from "@/components/molecules/DataTable"
import { KeyValueList } from "@/components/molecules/KeyValueList"
import { parseApiVersion } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { useDiscovery } from "@/api/hooks"
import { CellValue, columnText } from "../CellValue"
import { useBound } from "./pageState"
import { WidgetFrame } from "./WidgetFrame"

/** Shows fields of one object, usually another widget's `selectedRow`, or one row per item of a list in it. */
export function DetailWidget({ widget }: { widget: DetailWidgetSpec }) {
  const { value, missing } = useBound(widget.source)
  const obj = !missing.length && value && typeof value === "object" ? (value as ClusterObject) : undefined
  const discovery = useDiscovery(obj?.$cluster ?? DEFAULT_CLUSTER)
  const t = obj && discovery.data?.find((x) => x.group === parseApiVersion(obj.apiVersion).group && x.kind === obj.kind)
  const type = t && obj ? { cluster: obj.$cluster, group: t.group, version: t.version, resource: t.resource } : undefined
  return (
    <WidgetFrame title={widget.title} description={widget.description}>
      {!obj ? (
        <EmptyState icon="circle-help" title="Nothing selected" description={widget.emptyText} />
      ) : widget.rows ? (
        <ItemsTable items={getPath(obj, widget.rows)} fields={widget.fields} />
      ) : (
        <KeyValueList items={widget.fields.map((f) => ({ label: f.header, value: <CellValue column={f} obj={obj} type={type} /> }))} />
      )}
    </WidgetFrame>
  )
}

function ItemsTable({ items, fields }: { items: unknown; fields: Column[] }) {
  const rows = (Array.isArray(items) ? items : []) as K8sObject[]
  const columns: DataColumn<K8sObject>[] = fields.map((f, i) => ({
    id: String(i),
    header: f.header,
    align: f.align,
    cell: (row) => <CellValue column={f} obj={row} />,
    sortValue: (row) => columnText(f, row),
  }))
  return <DataTable rows={rows} columns={columns} getRowId={(row) => String(rows.indexOf(row))} pageSize={10} empty={<EmptyState icon="circle-help" title="None" description="The list is empty." />} />
}
