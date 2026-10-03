import { useQueries } from "@tanstack/react-query"
import { X } from "lucide-react"
import { useCallback, useMemo, useState, type ReactNode } from "react"
import { promRangeOptions, useDiscovery, useResourceList } from "@/api/hooks"
import { useClusters, useResourceView } from "@/api/idpHooks"
import { HUB_CLUSTER, type Column, type Where } from "@/api/idp"
import type { ClusterObject, ListQuery } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ColumnFilter } from "@/components/molecules/ColumnFilter"
import { ColumnPicker } from "@/components/molecules/ColumnPicker"
import { DataTable, type DataColumn, type SelectReason } from "@/components/molecules/DataTable"
import { ErrorState, PartialErrorBanner } from "@/components/molecules/ErrorState"
import { UsageCell } from "@/components/molecules/UsageCell"
import { UsedOfCell } from "@/components/molecules/UsedOfCell"
import { Button } from "@/components/ui/button"
import { focusSelectedRow } from "@/components/molecules/tableFocus"
import { columnFilterOptions, matchesColumnFilter } from "@/lib/columnFilters"
import { columnsKey, useColumnPrefs } from "@/lib/columnPrefs"
import { defaultColumns } from "@/lib/columns"
import { getPath } from "@/lib/path"
import { quantityOf } from "@/lib/quantity"
import { renderString } from "@/lib/template"
import { usageDescription, usageField, usageOf, type Usage } from "@/lib/usage"
import { matchesWhere } from "@/lib/where"
import { CellValue, columnText, columnValue, type ObjectHref } from "./CellValue"
import { ResourceActions } from "./ResourceActions"
import { ResourceDetailSheet } from "./ResourceDetailSheet"
import { usePodMetrics } from "./usePodMetrics"

export const rowKey = (o: ClusterObject) => `${o.$cluster}/${o.metadata.namespace ?? ""}/${o.metadata.name}`

/**
 * Lists any resource type, in one cluster or across many. Columns and actions
 * come from the type's ResourceView, else from the CRD's printer columns.
 * Those with a `priority` are optional, as `kubectl get -o wide`'s are: the
 * viewer turns columns on and off, which their browser remembers.
 * Beside the search box, the columns whose values are a choice among a few
 * (`lib/columnFilters.ts`) each offer them as a filter, in the browser.
 */
export function ResourceTable({
  query,
  where,
  columns,
  actions,
  allowDelete = true,
  allowEdit = true,
  details,
  detailsOpen,
  onCloseDetails,
  selectable,
  selectedKey,
  onSelect,
  onRowsChange,
  pageSize = 10,
  search = true,
  toolbar,
  emptyText,
  objectHref,
}: {
  query: ListQuery
  where?: Where[]
  columns?: Column[]
  /** Action names to offer per row; `"all"` for every action in the view. */
  actions?: string[] | "all"
  allowDelete?: boolean
  /** Offers "Edit": the type's ResourceForm, else its YAML. */
  allowEdit?: boolean
  /** Opens the clicked row in a details panel this table owns. */
  details?: boolean
  /** A panel owned elsewhere (a page's shared one) is showing a row of this table. */
  detailsOpen?: boolean
  /** Closes that panel, leaving the row selected. */
  onCloseDetails?: () => void
  selectable?: boolean
  selectedKey?: string
  onSelect?: (obj: ClusterObject | undefined, reason: SelectReason) => void
  /** Rows in display order, for navigating them from outside the table. */
  onRowsChange?: (rows: ClusterObject[]) => void
  pageSize?: number
  /** The search box, and the column filters beside it. */
  search?: boolean
  toolbar?: ReactNode
  emptyText?: string
  /** Where a row's name links to, instead of the object's own page. */
  objectHref?: ObjectHref
}) {
  const list = useResourceList(query)
  const discoveryCluster = query.cluster.includes("*") ? HUB_CLUSTER : query.cluster
  const discovery = useDiscovery(discoveryCluster)
  const type = discovery.data?.find((t) => t.group === query.group && t.resource === query.resource)
  const view = useResourceView(query.group, query.resource)
  const fanOut = query.cluster.includes("*")

  const allCols = useMemo(() => {
    // A table's own column that reads what one of the view's does says what that one says.
    const described = (c: Column): Column => {
      if (c.description) return c
      const same = view?.spec.columns?.find((v) => (v.path ?? v.template) === (c.path ?? c.template))
      return same?.description ? { ...c, description: same.description } : c
    }
    const base = columns?.map(described) ?? view?.spec.columns ?? defaultColumns(type, { showCluster: true })
    // A single-cluster list doesn't need a cluster column.
    return fanOut || columns ? base : base.filter((c) => c.path !== "$cluster")
  }, [columns, view, type, fanOut])
  const picks = useColumnPrefs(columnsKey(query, columns), allCols)
  const cols = picks.shown

  const matched = useMemo(() => (list.data?.items ?? []).filter((o) => matchesWhere(o, where)), [list.data, where])

  // Column filters: the values picked in each, by the column's header. What a column offers comes from every row, not those left.
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const columnFilters = useMemo(() => {
    if (!search) return []
    return cols.flatMap((c) => {
      const selected = picked[c.header] ?? []
      const options = columnFilterOptions(c, matched.map((o) => columnValue(c, o)), { first: c === allCols[0], selected })
      return options ? [{ column: c, options, selected }] : []
    })
  }, [search, cols, allCols, matched, picked])
  const filtering = columnFilters.some((f) => f.selected.length)
  const rows = useMemo(() => {
    const on = columnFilters.filter((f) => f.selected.length)
    return on.length ? matched.filter((o) => on.every((f) => matchesColumnFilter(columnValue(f.column, o), f.selected))) : matched
  }, [matched, columnFilters])

  // `$usage.cpu` and `$usage.memory` columns: what each row's pods use now, from one PodMetrics list.
  const wantsUsage = cols.some((c) => usageField(c.path))
  const metrics = usePodMetrics(wantsUsage ? query : null)
  const usage = useMemo(() => {
    const byColumn = new Map<Column, Map<string, Usage | undefined>>()
    if (!wantsUsage) return byColumn
    for (const c of cols) {
      if (!usageField(c.path)) continue
      byColumn.set(c, new Map(rows.map((o) => [rowKey(o), usageOf(o, metrics.index, c.pods === undefined ? undefined : String(renderString(c.pods, o)))])))
    }
    return byColumn
  }, [wantsUsage, cols, rows, metrics.index])

  // `used` columns: an instant query on each monitored cluster the rows are in, joined to them by labels.
  const { clusters } = useClusters()
  const usedCols = cols.filter((c) => c.used)
  const monitored = useMemo(() => {
    const on = new Set(clusters.filter((c) => c.spec.metrics).map((c) => c.metadata.name))
    return [...new Set(rows.map((o) => o.$cluster))].filter((c) => on.has(c)).sort()
  }, [clusters, rows])
  const asks = usedCols.flatMap((c) => monitored.map((cluster) => ({ column: c, cluster })))
  const answers = useQueries({ queries: asks.map((a) => promRangeOptions(a.cluster, a.column.used!.query, 0, 60)) })
  const usedOf = useMemo(() => {
    const by = new Map<Column, Map<string, number>>()
    asks.forEach((a, i) => {
      const m = by.get(a.column) ?? new Map<string, number>()
      for (const s of answers[i].data?.result ?? []) {
        const last = s.values[s.values.length - 1]
        const v = last && Number(last[1])
        if (v === undefined || !Number.isFinite(v)) continue
        m.set(`${a.cluster}\n${Object.keys(a.column.used!.match).map((l) => s.metric[l] ?? "").join("\n")}`, v)
      }
      by.set(a.column, m)
    })
    return by
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers.map((a) => a.dataUpdatedAt).join(), asks.length])
  const usedFor = (c: Column, o: ClusterObject) =>
    usedOf.get(c)?.get(`${o.$cluster}\n${Object.values(c.used!.match).map((p) => String(getPath(o, p) ?? "")).join("\n")}`)

  const dataColumns = useMemo<DataColumn<ClusterObject>[]>(() => cols.map((c) => {
    // Its place among all the columns, so a sort survives showing or hiding another.
    const i = allCols.indexOf(c)
    const field = usageField(c.path)
    if (field) {
      return {
        id: `${i}-${c.header}`,
        header: c.header,
        description: c.description ?? usageDescription(query, field),
        align: c.align ?? "right",
        cell: (o: ClusterObject) => <UsageCell usage={usage.get(c)?.get(rowKey(o))} field={field} loading={metrics.loading} note={metrics.unavailable.get(o.$cluster) ?? metrics.note} />,
        sortValue: (o: ClusterObject) => usage.get(c)?.get(rowKey(o))?.[field],
      }
    }
    return {
      id: `${i}-${c.header}`,
      header: c.header,
      description: c.description,
      align: c.align,
      cell: (o: ClusterObject) => {
        const used = c.used ? usedFor(c, o) : undefined
        const total = used !== undefined ? quantityOf(columnValue(c, o)) : undefined
        if (used !== undefined && total) return <UsedOfCell used={used} total={total} exact={String(columnValue(c, o))} />
        // Bold as beside a figure used, so the column reads alike either way.
        return c.used ? <span className="font-semibold"><CellValue column={c} obj={o} type={query} objectHref={objectHref} /></span> : <CellValue column={c} obj={o} type={query} objectHref={objectHref} />
      },
      sortValue: (o: ClusterObject) => {
        const v = columnValue(c, o)
        // `16Gi` sorts after `8Gi`, and `512Mi` before both.
        if (c.format === "bytes" || c.format === "cpu") return quantityOf(v)
        return typeof v === "number" ? v : v == null ? undefined : String(v)
      },
    }
  }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [cols, allCols, query, usage, metrics, usedOf, objectHref])

  const target = { ...query, namespaced: type?.namespaced ?? true }
  const actionSpecs = view?.spec.actions
  const only = actions === "all" ? undefined : (actions ?? [])
  // No action this table would offer means no actions column, and no hint for a key that does nothing.
  const withActions = allowDelete || allowEdit || !!actionSpecs?.some((a) => !only || only.includes(a.name))

  // `details` mode: this table owns the panel, and the rows it is showing are
  // what the panel's prev/next step through. The selected row and whether the
  // panel shows are separate state, so closing it leaves the row selected.
  const [opened, setOpened] = useState<ClusterObject>()
  const [showPanel, setShowPanel] = useState(false)
  const select = (row: ClusterObject | undefined, reason: SelectReason) => {
    setOpened(row)
    if (!row) setShowPanel(false)
    else if (reason === "activate") setShowPanel(true)
  }
  // Closing from the panel's own keys or buttons leaves the keyboard on the row it was showing.
  const closePanel = () => {
    focusSelectedRow()
    setShowPanel(false)
  }
  const [shown, setShown] = useState<ClusterObject[]>([])
  const trackRows = useCallback((next: ClusterObject[]) => setShown((prev) => (prev.length === next.length && prev.every((r, i) => r === next[i]) ? prev : next)), [])
  const index = opened ? shown.findIndex((r) => rowKey(r) === rowKey(opened)) : -1
  const nav =
    index >= 0
      ? {
          index,
          count: shown.length,
          onPrev: index > 0 ? () => setOpened(shown[index - 1]) : undefined,
          onNext: index < shown.length - 1 ? () => setOpened(shown[index + 1]) : undefined,
        }
      : undefined

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {list.data && <PartialErrorBanner errors={list.data.errors} />}
      <DataTable
        rows={rows}
        columns={dataColumns}
        getRowId={rowKey}
        loading={list.isPending}
        error={
          !list.isError ? undefined : (list.error as { status?: number }).status === 404 ? (
            // A list only 404s when the cluster doesn't serve the type, which a fan-out skips too: not a failure.
            <EmptyState icon="package" title="Not installed" description={`${query.cluster} doesn't serve ${query.group ? `${query.resource}.${query.group}` : query.resource}.`} />
          ) : (
            <ErrorState error={list.error} />
          )
        }
        empty={<EmptyState icon="search" title={filtering ? "Nothing matches the active filters" : (emptyText ?? "Nothing here")} description={query.namespace ? `No ${query.resource} in ${query.namespace}.` : `No ${query.resource} match.`} />}
        pageSize={pageSize}
        searchText={search ? (o) => [o.metadata.name, o.metadata.namespace, o.$cluster, ...cols.filter((c) => !usageField(c.path)).map((c) => columnText(c, o))].join(" ") : undefined}
        selectedId={details ? (opened && rowKey(opened)) : selectedKey}
        onSelect={details ? select : selectable ? onSelect : undefined}
        onRowsChange={details ? trackRows : onRowsChange}
        keyboardNav
        detailsOpen={details ? showPanel && !!opened : detailsOpen}
        onCloseDetails={details ? closePanel : onCloseDetails}
        toolbar={
          <>
            {toolbar}
            {allCols.length > 1 && (
              <ColumnPicker
                columns={allCols.map((c, i) => ({ id: String(i), label: c.header, shown: picks.isShown(c), locked: i === 0 }))}
                changed={picks.changed}
                onToggle={(id) => picks.toggle(allCols[Number(id)])}
                onReset={picks.reset}
              />
            )}
          </>
        }
        filters={
          columnFilters.length ? (
            <>
              {columnFilters.map((f) => (
                <ColumnFilter key={f.column.header} label={f.column.header} options={f.options} selected={f.selected} onChange={(selected) => setPicked((p) => ({ ...p, [f.column.header]: selected }))} />
              ))}
              {filtering && (
                <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setPicked({})}>
                  Reset <X />
                </Button>
              )}
            </>
          ) : undefined
        }
        rowActions={
          withActions
            ? (o) => (
                <ResourceActions target={{ ...target, cluster: o.$cluster }} obj={o} actions={actionSpecs} only={only} allowDelete={allowDelete} allowEdit={allowEdit} />
              )
            : undefined
        }
      />
      {details && (
        <ResourceDetailSheet
          objRef={showPanel && opened ? { ...query, cluster: opened.$cluster, namespace: opened.metadata.namespace, name: opened.metadata.name } : undefined}
          nav={nav}
          onClose={closePanel}
        />
      )}
    </div>
  )
}
