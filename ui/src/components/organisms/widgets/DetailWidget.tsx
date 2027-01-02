import { useMemo } from "react"
import type { Column, DetailWidget as DetailWidgetSpec, OrderBy, Where } from "@/api/idp"
import { DEFAULT_CLUSTER } from "@/api/idp"
import type { ClusterObject, K8sObject } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { DataTable, type DataColumn } from "@/components/molecules/DataTable"
import { KeyValueList } from "@/components/molecules/KeyValueList"
import { parseApiVersion } from "@/lib/k8s"
import { compareBy } from "@/lib/order"
import { getPath } from "@/lib/path"
import { matchesWhere } from "@/lib/where"
import { useDiscovery } from "@/api/hooks"
import { CellValue, columnText, shownText } from "../CellValue"
import { useBound } from "./pageState"
import { WidgetFrame } from "./WidgetFrame"

/** Shows fields of one object, usually another widget's `selectedRow`, or one row per item of a list in it. */
export function DetailWidget({ widget }: { widget: DetailWidgetSpec }) {
  const { value, missing } = useBound(widget.source)
  const { value: where } = useBound(widget.where)
  const obj = !missing.length && value && typeof value === "object" ? (value as ClusterObject) : undefined
  const discovery = useDiscovery(obj?.$cluster ?? DEFAULT_CLUSTER)
  const t = obj && discovery.data?.find((x) => x.group === parseApiVersion(obj.apiVersion).group && x.kind === obj.kind)
  const type = t && obj ? { cluster: obj.$cluster, group: t.group, version: t.version, resource: t.resource } : undefined
  return (
    // A table of its rows runs to the card's edges (labels, annotations); its fields stay padded.
    <WidgetFrame title={widget.title} description={widget.description} flush={!!obj && !!widget.rows}>
      {!obj ? (
        <EmptyState icon="circle-help" title="Nothing selected" description={widget.emptyText} />
      ) : widget.rows ? (
        <ItemsTable owner={obj} items={getPath(obj, widget.rows)} where={where} order={widget.order} current={widget.current ? Number(getPath(obj, widget.current) ?? NaN) : undefined} fields={widget.fields} search={widget.search} />
      ) : (
        <KeyValueList items={widget.fields.filter((f) => !f.hideWhenEmpty || columnText(f, obj)).map((f) => ({ label: f.header, value: <CellValue column={f} obj={obj} type={type} /> }))} />
      )}
    </WidgetFrame>
  )
}

/** A row per item of a list, or per key of a map (its `key` and `value`). */
export function itemRows(items: unknown): K8sObject[] {
  if (Array.isArray(items)) return items
  if (!items || typeof items !== "object") return []
  return Object.entries(items)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({ key, value }) as unknown as K8sObject)
}

/** Items done in order, each saying whether it is done, by the index of the one it is at (none known: nothing is said). */
function withProgress(rows: K8sObject[], current: number): K8sObject[] {
  if (Number.isNaN(current)) return rows
  return rows.map((row, i) => ({ ...row, $progress: i < current ? "Done" : i === current ? "Current" : "Next" }))
}

/** `owner`: the object the items are of, whose cluster and namespace their references are in. `current`: see `DetailWidget.current`. */
function ItemsTable({ owner, items, where, order, current, fields, search }: { owner: ClusterObject; items: unknown; where?: Where[]; order?: OrderBy[]; current?: number; fields: Column[]; search?: boolean }) {
  const rows = useMemo(() => {
    const own = itemRows(items).map((row) => (row && typeof row === "object" ? ({ ...row, $object: owner } as K8sObject) : row))
    const steps = current === undefined ? own : withProgress(own, current)
    const shown = where?.length ? steps.filter((row) => matchesWhere(row, where)) : steps
    return order?.length ? [...shown].sort(compareBy(order)) : shown
  }, [items, where, order, current, owner])
  const ids = useMemo(() => new Map(rows.map((row, i) => [row, String(i)])), [rows])
  const columns: DataColumn<K8sObject>[] = fields.map((f, i) => ({
    id: String(i),
    header: f.header,
    align: f.align,
    cell: (row) => <CellValue column={f} obj={row} owner={owner} />,
    sortValue: (row) => shownText(f, columnText(f, row)),
  }))
  return <DataTable rows={rows} columns={columns} getRowId={(row) => ids.get(row) ?? ""} pageSize={10} searchText={search ? (row) => fields.map((f) => columnText(f, row)).join(" ") : undefined} empty={<EmptyState icon="circle-help" title="None" description="The list is empty." />} />
}
