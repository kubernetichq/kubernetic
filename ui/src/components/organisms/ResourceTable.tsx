import { useMemo, type ReactNode } from "react"
import { useDiscovery, useResourceList } from "@/api/hooks"
import { useResourceView } from "@/api/idpHooks"
import { HUB_CLUSTER, type Column, type Where } from "@/api/idp"
import type { ClusterObject, ListQuery } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { DataTable, type DataColumn } from "@/components/molecules/DataTable"
import { ErrorState, PartialErrorBanner } from "@/components/molecules/ErrorState"
import { defaultColumns } from "@/lib/columns"
import { matchesWhere } from "@/lib/where"
import { CellValue, columnText, columnValue } from "./CellValue"
import { ResourceActions } from "./ResourceActions"

export const rowKey = (o: ClusterObject) => `${o.$cluster}/${o.metadata.namespace ?? ""}/${o.metadata.name}`

/**
 * Lists any resource type, in one cluster or across many. Columns and actions
 * come from the type's ResourceView, else from the CRD's printer columns.
 */
export function ResourceTable({
  query,
  where,
  columns,
  actions,
  allowDelete = true,
  selectable,
  selectedKey,
  onSelect,
  onRowsChange,
  pageSize = 10,
  search = true,
  toolbar,
  emptyText,
}: {
  query: ListQuery
  where?: Where[]
  columns?: Column[]
  /** Action names to offer per row; `"all"` for every action in the view. */
  actions?: string[] | "all"
  allowDelete?: boolean
  selectable?: boolean
  selectedKey?: string
  onSelect?: (obj: ClusterObject | undefined) => void
  /** Rows in display order, for navigating them from outside the table. */
  onRowsChange?: (rows: ClusterObject[]) => void
  pageSize?: number
  search?: boolean
  toolbar?: ReactNode
  emptyText?: string
}) {
  const list = useResourceList(query)
  const discoveryCluster = query.cluster.includes("*") ? HUB_CLUSTER : query.cluster
  const discovery = useDiscovery(discoveryCluster)
  const type = discovery.data?.find((t) => t.group === query.group && t.resource === query.resource)
  const view = useResourceView(query.group, query.resource)
  const fanOut = query.cluster.includes("*")

  const cols = useMemo(() => {
    const base = columns ?? view?.spec.columns ?? defaultColumns(type, { showCluster: true })
    // A single-cluster list doesn't need a cluster column.
    return fanOut || columns ? base : base.filter((c) => c.path !== "$cluster")
  }, [columns, view, type, fanOut])

  const rows = useMemo(() => (list.data?.items ?? []).filter((o) => matchesWhere(o, where)), [list.data, where])

  const dataColumns = useMemo<DataColumn<ClusterObject>[]>(() => cols.map((c, i) => ({
    id: `${i}-${c.header}`,
    header: c.header,
    align: c.align,
    cell: (o) => <CellValue column={c} obj={o} type={query} />,
    sortValue: (o) => {
      const v = columnValue(c, o)
      return typeof v === "number" ? v : v == null ? undefined : String(v)
    },
  })), [cols, query])

  const target = { ...query, namespaced: type?.namespaced ?? true }
  const withActions = actions !== undefined || allowDelete
  const actionSpecs = view?.spec.actions

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {list.data && <PartialErrorBanner errors={list.data.errors} />}
      <DataTable
        rows={rows}
        columns={dataColumns}
        getRowId={rowKey}
        loading={list.isPending}
        error={list.isError ? <ErrorState error={list.error} /> : undefined}
        empty={<EmptyState icon="search" title={emptyText ?? "Nothing here"} description={query.namespace ? `No ${query.resource} in ${query.namespace}.` : `No ${query.resource} match.`} />}
        pageSize={pageSize}
        searchText={search ? (o) => [o.metadata.name, o.metadata.namespace, o.$cluster, ...cols.map((c) => columnText(c, o))].join(" ") : undefined}
        selectedId={selectedKey}
        onSelect={selectable ? onSelect : undefined}
        onRowsChange={onRowsChange}
        toolbar={toolbar}
        rowActions={
          withActions
            ? (o) => (
                <ResourceActions target={{ ...target, cluster: o.$cluster }} obj={o} actions={actionSpecs} only={actions === "all" ? undefined : (actions ?? [])} allowDelete={allowDelete} />
              )
            : undefined
        }
      />
    </div>
  )
}
