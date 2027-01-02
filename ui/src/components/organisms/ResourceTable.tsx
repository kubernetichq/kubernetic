import { useQueries } from "@tanstack/react-query"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { promRangeOptions, useAccess } from "@/api/hooks"
import { useClusters, useFleetDiscovery, useView, useWidgetList, type WidgetQuery } from "@/api/idpHooks"
import { HUB_CLUSTER, LOCAL_MODE } from "@/api/idp"
import type { Column, OrderBy, Where } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { useCardEdge } from "@/components/molecules/cardEdge"
import { ColumnFilterChips, ColumnFilterMenu, PageFilterChips, type PageFilter } from "@/components/molecules/ColumnFilters"
import { ColumnPicker } from "@/components/molecules/ColumnPicker"
import { DataTable, type DataColumn, type RowGrouping, type SelectReason, type Sort } from "@/components/molecules/DataTable"
import { GroupByMenu } from "@/components/molecules/GroupByMenu"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { ErrorState, PartialErrorBanner } from "@/components/molecules/ErrorState"
import { typeOfRow, typesOf, isAnyResource } from "@/lib/anyType"
import { UsageCell } from "@/components/molecules/UsageCell"
import { UsedOfCell } from "@/components/molecules/UsedOfCell"
import { focusSelectedRow } from "@/components/molecules/tableFocus"
import { TableMenu } from "@/components/molecules/TableMenu"
import { columnFilterOptions, filterValues, matchesColumnFilter, matchesMetadataFilter, metadataFilterOptions, metadataFilterText, metadataKeyCounts, metadataKeyOptions } from "@/lib/columnFilters"
import { columnsKey, useColumnPrefs, type MetadataField } from "@/lib/columnPrefs"
import { useGroupPref } from "@/lib/groupPrefs"
import { typeColumns } from "@/lib/columns"
import { singleNamespace, splitNamespaces } from "@/lib/names"
import { hasMetrics } from "@/lib/metricsSource"
import { displayStatus, isPartial } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { quantityOf } from "@/lib/quantity"
import { typeName } from "@/lib/requires"
import { slimColumn, slimPath, slimQuery, slimWhere } from "@/lib/slim"
import { compareBy } from "@/lib/order"
import { renderString } from "@/lib/template"
import { fileName } from "@/lib/download"
import { kubectlCommand } from "@/lib/tableExport"
import { usageDescription, usageField, usageOf, type Usage } from "@/lib/usage"
import { ratioFinished, ratioOf, ratioRank } from "@/lib/ratio"
import { can } from "@/lib/access"
import { intentOf } from "@/lib/status"
import { matchesWhere } from "@/lib/where"
import { CellValue, columnText, columnValue, shownText, valueText, type ObjectHref } from "./CellValue"
import { useFlashes } from "@/components/molecules/useFlashes"
import { ResourceActions } from "./ResourceActions"
import { ToggleCell } from "./ToggleCell"
import { ResourceDetailSheet } from "./ResourceDetailSheet"
import { readsNewest, useNewest, withoutNewest } from "./useNewest"
import { usePodMetrics } from "./usePodMetrics"

/** By its kind too: a list of every type of a group (`resource: "*"`) may hold two of one name. */
export const rowKey = (o: ClusterObject) => `${o.$cluster}/${o.kind ?? ""}/${o.metadata.namespace ?? ""}/${o.metadata.name}`

/** The formats whose change is news. */
const FLASHES = new Set(["status", "ratio", "countAge", "boolean", "image", "revision"])

/** What of a cell is compared: of restarts their count, as how long ago the last was is printed anew with any change. */
const flashValue = (c: Column, o: ClusterObject) => (c.format === "countAge" ? columnText(c, o).split(" ")[0] : columnText(c, o))

/** A row that wasn't there may only have been listed late: it is new when its object is. */
const justCreated = (o: ClusterObject) => Date.now() - Date.parse(o.metadata.creationTimestamp ?? "") < 60_000

/** A grouping by a path no shown column has, kept apart from a column's header. */
const GROUP_PATH = "$path:"

/** The group a value puts its row in: as it is filtered by, a list's items together; `""` for none. */
const groupKey = (value: unknown) => filterValues(value)?.join(", ") ?? ""

/** A path as a menu names it: its last step, e.g. `$status` → "Status", `status.phase` → "Phase"; a label's or an annotation's (`metadata.labels["a.b/c"]`) is its key, as it is. */
const pathLabel = (path: string) => {
  const key = /\["([^"]+)"\]$/.exec(path)?.[1]
  if (key) return key
  const last = path.split(".").pop()!.replace(/^\$/, "")
  return last.charAt(0).toUpperCase() + last.slice(1)
}

/**
 * Lists any resource type, in one cluster or across many. Actions come from
 * the type's View. So do columns where it sets them; else they are
 * the type's own, as `kubectl get` prints it (`typeColumns`). Those with a
 * `priority` are optional, as `-o wide`'s are: the viewer turns columns on
 * and off, which their browser remembers, and adds a label or an annotation
 * as a column, by its key, from the same menu.
 * Every column (`lib/columnFilters.ts`) can be filtered by its values, in
 * the browser: from the filters menu, with what is picked beside the search
 * box. A column's `filterDefault` starts picked. Labels and annotations are
 * in the menu too, with no column to show: by key, each offering that it
 * exists, that it doesn't, and the values the rows hold for it.
 * Rows are grouped by any column that can be filtered (`GroupByMenu`), as
 * Notion's are, the pick remembered as the columns are; `groupBy` is the
 * table's own.
 * The list is metadata-only (`ListQuery.metadataOnly`) while nothing the
 * table reads is beyond each object's metadata and its row's cells
 * (`lib/slim.ts`): its columns, shown or not, conditions, grouping and order. A
 * row's menu then fetches its object whole when opened, and the details
 * panel shows its own.
 */
export function ResourceTable({
  query,
  where,
  filterWhere,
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
  fill,
  groupBy,
  order: ownOrder,
  search = true,
  initialSearch,
  toolbar,
  emptyText,
  objectHref,
  pageFilters,
  onClearPageFilter,
  pageFiltersChanged,
  onResetPageFilters,
  needsObjects,
}: {
  query: WidgetQuery
  where?: Where[]
  /** The conditions of `pageFilters`: they narrow the rows as `where` does, but are the viewer's, so the count says how many they leave of how many. */
  filterWhere?: Where[]
  columns?: Column[]
  /** Action names to offer per row; `"all"` for every action in the view. */
  actions?: string[] | "all"
  allowDelete?: boolean
  /** Offers "Edit": the type's Form, else its YAML. */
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
  /** As tall as the screen leaves it: the screen's one table, which scrolls, not the page (`DataTable`'s `fill`). */
  fill?: boolean
  /** A path the rows are grouped by at first (`TableWidget.groupBy`); the viewer picks another column, or none, from the table's menu. */
  groupBy?: string
  /** The order the rows start in (`TableWidget.order`), in place of its view's `sort` and `order`, before any column the viewer sorts by. */
  order?: OrderBy[]
  /** The search box, and the column filters beside it. */
  search?: boolean
  /** What the search box starts with. */
  initialSearch?: string
  toolbar?: ReactNode
  emptyText?: string
  /** Where a row's name links to, instead of the object's own page. */
  objectHref?: ObjectHref
  /** Filters set elsewhere on the page whose conditions are in `where`: shown with the table's own, beside the search box and in its filters menu. */
  pageFilters?: PageFilter[]
  onClearPageFilter?: (id: string) => void
  /** The page's filters differ from where it started; with `onResetPageFilters`, which puts them back. Unset: any is a change, and reset clears them. */
  pageFiltersChanged?: boolean
  onResetPageFilters?: () => void
  /** What `onSelect` is given is read further than the table shows it (a Page's selected row, which its templates read): rows come whole. */
  needsObjects?: boolean
}) {
  const discovery = useFleetDiscovery(query.cluster, query.group)
  // Every type of a group (`resource: "*"`) stands as one, printed as its first is; each row has its own (`typeOfRow`).
  const any = isAnyResource(query)
  const type = useMemo(() => {
    const types = typesOf(query, discovery.data)
    return any && types.length ? { ...types[0], namespaced: types.some((t) => t.namespaced) } : types[0]
  }, [query, discovery.data, any])
  const view = useView(query.group, query.resource)
  const order = ownOrder?.length ? ownOrder : view?.spec.order
  const fanOut = query.cluster.includes("*")

  // Metadata-only, as far as what the table reads is known before its list: its own columns, its
  // view's, its CRD's printer columns (the server's table is cells), its conditions and grouping.
  // A type whose columns turn out to read more (one its table prints nothing but `-o wide` of) is
  // listed whole from then on.
  const typeId = `${query.group}/${query.resource}`
  const [wholeType, setWholeType] = useState<string>()
  const slim = useMemo(() => {
    if (needsObjects || wholeType === typeId) return false
    if (!slimWhere(where, query) || !slimWhere(filterWhere, query) || (groupBy && !slimPath(groupBy, query)) || order?.some((s) => !slimPath(s.path, query))) return false
    // With the view's, as they are shown: an extra column of its takes the place of the type's own of that header.
    const known = columns ?? (type?.printerColumns?.length ? typeColumns(view, type, { showCluster: true }) : (view?.spec.columns ?? view?.spec.extraColumns ?? []))
    return known.every((c) => slimColumn(c, query))
  }, [needsObjects, wholeType, typeId, where, filterWhere, groupBy, order, columns, view, type, query])
  const listQuery = useMemo(() => slimQuery(query, slim), [query, slim])
  const list = useWidgetList(listQuery)
  const partial = !!listQuery.metadataOnly

  const ownCols = useMemo(() => {
    // A table's own column that reads what one of the view's does says what that one says.
    const described = (c: Column): Column => {
      if (c.description) return c
      const same = view?.spec.columns?.find((v) => JSON.stringify(v.cases ?? v.path ?? v.template) === JSON.stringify(c.cases ?? c.path ?? c.template))
      return same?.description ? { ...c, description: same.description } : c
    }
    const base = columns?.map(described) ?? typeColumns(view, type, { showCluster: true, table: list.data?.columns })
    if (columns) return base
    // A list of one cluster doesn't need a cluster column, nor one of a single namespace a namespace column: as `kubectl get` without -A.
    return base.filter((c) => (fanOut || c.path !== "$cluster") && (!singleNamespace(query.namespace) || c.path !== "metadata.namespace"))
  }, [columns, view, type, fanOut, query.namespace, list.data?.columns])
  const picks = useColumnPrefs(columnsKey(query, columns), ownCols)
  // With the labels and annotations the viewer added as columns.
  const allCols = picks.columns
  const cols = picks.shown
  const isAdded = picks.isAdded
  useEffect(() => {
    if (partial && list.data && !allCols.every((c) => slimColumn(c, query))) setWholeType(typeId)
  }, [partial, list.data, allCols, query, typeId])

  // With the newest of what names each row (its view's `newest`), where anything shown reads it.
  const newest = view?.spec.newest
  const listed = useNewest(list.data?.items, query, newest && readsNewest(cols, where, order, groupBy) ? newest : undefined)
  // What changes while it is looked at flashes: what says how an object is, never what moves by itself (ages, usage).
  const flashOf = useFlashes(listed, JSON.stringify(listQuery), rowKey, justCreated, cols.flatMap((c) => (FLASHES.has(c.format ?? "") ? [{ id: `${allCols.indexOf(c)}-${c.header}`, value: (o: ClusterObject) => flashValue(c, o) }] : [])))
  // What the table holds, and what the page's filters leave of it.
  const all = useMemo(() => {
    const items = (listed ?? []).filter((o) => matchesWhere(o, where))
    return order?.length ? items.sort(compareBy(order)) : items
  }, [listed, where, order])
  const matched = useMemo(() => (filterWhere?.length ? all.filter((o) => matchesWhere(o, filterWhere)) : all), [all, filterWhere])

  // The labels and annotations to add as columns: the keys the rows hold.
  const addable = useMemo(
    () =>
      (["labels", "annotations"] as const).flatMap((field) => {
        const selected = picks.addedKeys[field]
        const options = metadataKeyOptions(matched.map((o) => o.metadata[field]), selected)
        return options.length ? [{ id: field, label: field === "labels" ? "Labels" : "Annotations", options, selected }] : []
      }),
    [matched, picks.addedKeys],
  )

  // Column filters: the values picked in each, by the column's header, where they differ from
  // the column's `filterDefault`. What a column offers comes from every row, not those left.
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const pick = (id: string, selected: string[]) => setPicked((p) => ({ ...p, [id]: selected }))
  const columnFilters = useMemo(() => {
    if (!search) return []
    const ofColumns = cols.flatMap((c) => {
      // A label or annotation added as a column is filtered where every one is: under Labels and Annotations.
      if (isAdded(c)) return []
      const initial = c.filterDefault?.map(String) ?? []
      const selected = picked[c.header] ?? initial
      const options = columnFilterOptions(c, matched.map((o) => columnValue(c, o)), { selected })
      // Ticking back what was unticked is no change.
      const changed = selected.length !== initial.length || selected.some((v) => !initial.includes(v))
      const format = (v: string) => valueText(c, v) || "None"
      return options ? [{ id: c.header, label: c.header, options: options.map((o) => ({ ...o, label: format(o.value) })), format, selected, changed, matches: (o: ClusterObject) => matchesColumnFilter(columnValue(c, o), selected) }] : []
    })
    // Labels and annotations, whatever columns are shown: `$` keeps their ids apart from a column's header.
    const ofMetadata = (["labels", "annotations"] as const).flatMap((field) => {
      const id = `$${field}`
      const selected = picked[id] ?? []
      const options = metadataFilterOptions(matched.map((o) => o.metadata[field]), { selected })
      const label = field === "labels" ? "Labels" : "Annotations"
      return options ? [{ id, label, options, groupCounts: metadataKeyCounts(options), selected, format: metadataFilterText, changed: selected.length > 0, matches: (o: ClusterObject) => matchesMetadataFilter(o.metadata[field], selected) }] : []
    })
    return [...ofColumns, ...ofMetadata]
  }, [search, cols, isAdded, matched, picked])
  const filtering = columnFilters.some((f) => f.selected.length)

  // Grouping: by a column with values to group by (those it can be filtered by), but the first,
  // which names each row; the table's `groupBy` at first, a column of that path else the value there.
  const groupable = useMemo(
    () => (search ? cols.filter((c, i) => i > 0 && columnFilterOptions(c, matched.map((o) => columnValue(c, o))) !== undefined) : []),
    [search, cols, matched],
  )
  const ownGroup = groupBy ? (cols.find((c) => c.path === groupBy)?.header ?? `${GROUP_PATH}${groupBy}`) : ""
  // Remembered for the type's tables that start grouped alike: a chart's apart from its list screen.
  const groupPref = useGroupPref(`${columnsKey(query, columns)}|${ownGroup}`, ownGroup)
  const groupOptions = useMemo(
    () => [...(ownGroup.startsWith(GROUP_PATH) ? [{ id: ownGroup, label: pathLabel(groupBy!) }] : []), ...groupable.map((c) => ({ id: c.header, label: c.header }))],
    [ownGroup, groupBy, groupable],
  )
  const grouping = useMemo<RowGrouping<ClusterObject> | undefined>(() => {
    const id = groupPref.groupBy
    if (id.startsWith(GROUP_PATH)) {
      const path = id.slice(GROUP_PATH.length)
      return { id, key: (o) => groupKey(getPath(o, path)), label: path === "$status" ? (key) => (key ? <StatusBadge value={key} /> : "None") : undefined }
    }
    const c = id ? groupable.find((g) => g.header === id) : undefined
    if (!c) return undefined
    return {
      id,
      key: (o) => groupKey(columnValue(c, o)),
      // A status reads as it does in its column.
      label: c.format === "status" ? (key, first) => (key ? <CellValue column={c} obj={first} type={query} /> : "None") : undefined,
    }
  }, [groupPref.groupBy, groupable, query])
  const rows = useMemo(() => {
    const on = columnFilters.filter((f) => f.selected.length)
    return on.length ? matched.filter((o) => on.every((f) => f.matches(o))) : matched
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
  const rowClusters = useMemo(() => [...new Set(rows.map((o) => o.$cluster))].sort(), [rows])
  const asks = usedCols.flatMap((c) =>
    clusters.filter((k) => rowClusters.includes(k.metadata.name) && hasMetrics(k, c.used!.source)).map((k) => ({ column: c, cluster: k.metadata.name })),
  )
  const answers = useQueries({ queries: asks.map((a) => promRangeOptions(a.cluster, a.column.used!.query, 0, 60, a.column.used!.source)) })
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

  const namespaced = type?.namespaced ?? true
  const access = useAccess()
  // The actions this table offers that turn a yes or no column over.
  const viewActions = view?.spec.actions
  const togglesOf = (header: string) => (viewActions ?? []).filter((x) => x.toggles === header && (actions === "all" || (actions ?? []).includes(x.name)))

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
        cell: (o: ClusterObject) => (
          <UsageCell
            usage={usage.get(c)?.get(rowKey(o))}
            field={field}
            loading={metrics.loading}
            note={metrics.unavailable.get(o.$cluster) ?? metrics.note}
            // A row by its metadata alone says what its usage is a share of only once asked, on hover; not one `pods` picks for.
            objRef={isPartial(o) && c.pods === undefined ? { cluster: o.$cluster, group: query.group, version: query.version, resource: query.resource, namespace: o.metadata.namespace, name: o.metadata.name } : undefined}
          />
        ),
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
        const type = any ? { ...typeOfRow(query, discovery.data, o), cluster: o.$cluster } : query
        if (used !== undefined && total) return <UsedOfCell used={used} total={total} exact={String([columnValue(c, o)].flat().length > 1 ? total : columnValue(c, o))} />
        // Bold as beside a figure used, so the column reads alike either way.
        const toggles = c.format === "boolean" ? togglesOf(c.header) : []
        if (toggles.length && /^(true|false)$/i.test(columnText(c, o))) {
          const target = { ...query, ...type, namespaced, cluster: o.$cluster }
          if (can(access, "patch", { ...target, namespace: o.metadata.namespace })) return <ToggleCell header={c.header} value={columnValue(c, o)} obj={withoutNewest(o)} target={target} partial={partial} actions={toggles} />
        }
        return c.used ? <span className="font-semibold"><CellValue column={c} obj={o} type={type} objectHref={objectHref} /></span> : <CellValue column={c} obj={o} type={type} objectHref={objectHref} />
      },
      sortLast: c.format === "ratio" || c.format === "status" ? (o: ClusterObject) => ratioFinished(columnValue(c, o), intentOf(displayStatus(o), c.intents)) : undefined,
      sortValue: (o: ClusterObject) => {
        const v = columnValue(c, o)
        // `16Gi` sorts after `8Gi`, and `512Mi` before both.
        if (c.format === "bytes" || c.format === "cpu") return quantityOf(v)
        // As it reads, not by its registry.
        if (c.format === "image" || c.format === "revision") return shownText(c, String(v ?? ""))
        // By how much is ready, as its boxes show; a CRD's status column may print one too (`CellValue`).
        if (c.format === "ratio" || (c.format === "status" && !c.ref && ratioOf(v))) return ratioRank(v, intentOf(displayStatus(o), c.intents))
        return typeof v === "number" ? v : v == null ? undefined : String(v)
      },
    }
  }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [cols, allCols, query, any && discovery.data, usage, metrics, usedOf, objectHref, viewActions, actions, access, namespaced, partial])

  const sortId = !ownOrder?.length && view?.spec.sort ? dataColumns.find((c) => c.header === view.spec.sort!.column)?.id : undefined
  const defaultSort: Sort | undefined = sortId === undefined ? undefined : { id: sortId, dir: view!.spec.sort!.descending ? -1 : 1 }


  // What the "…" exports (`TableMenu`): the rows listed, in their order, under the columns shown,
  // read when asked, so the menu doesn't render anew on every change to them.
  const exported = useRef<{ rows: ClusterObject[]; cols: Column[]; usage: typeof usage }>({ rows: [], cols, usage })
  useEffect(() => {
    exported.current.cols = cols
    exported.current.usage = usage
  }, [cols, usage])
  const onListed = useCallback((rows: ClusterObject[]) => {
    exported.current.rows = rows
  }, [])
  const exportData = useCallback(() => {
    const { rows, cols, usage } = exported.current
    return {
      headers: cols.map((c) => c.header),
      rows: rows.map((o) => cols.map((c) => {
        const field = usageField(c.path)
        return field ? usage.get(c)?.get(rowKey(o))?.[field] : columnValue(c, o)
      })),
    }
  }, [])
  // The command lists the clusters a fan-out found what the filters leave in (each a kubeconfig context of
  // its name), never the local store, which no kubectl reaches; and the namespaces ticked in the Namespace
  // column's filter, else the scope's.
  const nsColumn = cols.find((c) => c.path === "metadata.namespace" && !isAdded(c))
  const tickedNamespaces = (nsColumn && columnFilters.find((f) => f.id === nsColumn.header)?.selected.filter(Boolean)) || []
  const commandClusters = useMemo(
    () => (fanOut ? [...new Set(rows.map((o) => o.$cluster))].sort() : [query.cluster]).filter((c) => !(LOCAL_MODE && c === HUB_CLUSTER)),
    [fanOut, rows, query.cluster],
  )
  const command = commandClusters.length && (!any || type)
    ? kubectlCommand({
        group: query.group,
        resource: any ? typesOf(query, discovery.data).map((t) => t.resource) : query.resource,
        namespaced,
        clusters: commandClusters,
        namespace: tickedNamespaces.length ? tickedNamespaces.join("|") : query.namespace,
        labelSelector: query.labelSelector,
      })
    : undefined
  const exportName = fileName(any ? query.group : query.resource, fanOut ? undefined : query.cluster, singleNamespace(query.namespace))

  const actionSpecs = view?.spec.actions
  // No action this table would offer means no actions column, and no hint for a key that does nothing.
  const withActions = allowDelete || allowEdit || !!actionSpecs?.some((a) => actions === "all" || (actions ?? []).includes(a.name))
  // The same function from one render to the next: a row (`DataRow`) renders again only when what it shows
  // changes, and a new one would render every row again on anything the table does (a click opening the panel).
  const rowActions = useMemo(() => {
    if (!withActions) return undefined
    const target = { ...query, namespaced }
    const types = any ? discovery.data : undefined
    const only = actions === "all" ? undefined : (actions ?? [])
    return (o: ClusterObject) => (
      <ResourceActions target={{ ...target, ...typeOfRow(query, types, o), cluster: o.$cluster }} obj={withoutNewest(o)} partial={partial} actions={actionSpecs} only={only} allowDelete={allowDelete} allowEdit={allowEdit} />
    )
  }, [withActions, query, any, any && discovery.data, namespaced, actions, partial, actionSpecs, allowDelete, allowEdit])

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
  // The panel's rows, and the caller's too.
  const rowsChanged = useCallback(
    (next: ClusterObject[]) => {
      if (details) trackRows(next)
      onRowsChange?.(next)
    },
    [details, trackRows, onRowsChange],
  )
  // In a card whose edges the table runs to, the banner keeps the card's padding.
  const edge = useCardEdge()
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

  // The toolbar's menus: its buttons where it has room, else the "…"'s submenus (`InTableMenu`).
  const menusRef = useRef<HTMLDivElement>(null)
  const menusShown = useCallback(() => !!menusRef.current?.getClientRects().length, [])
  const filtersDiffer = columnFilters.some((f) => f.changed) || (pageFiltersChanged ?? !!pageFilters?.length)
  const toolbarMenus = (
    <>
      {(columnFilters.length > 0 || !!pageFilters?.length || !!pageFiltersChanged) && (
        <ColumnFilterMenu
          filters={columnFilters}
          changed={columnFilters.some((f) => f.changed)}
          onChange={pick}
          onReset={() => setPicked({})}
          page={pageFilters}
          onClearPage={onClearPageFilter}
          pageChanged={pageFiltersChanged}
          onResetPage={onResetPageFilters}
        />
      )}
      {groupOptions.length > 0 && (
        <GroupByMenu options={groupOptions} value={grouping?.id ?? ""} changed={groupPref.changed} onChange={groupPref.set} onReset={groupPref.reset} />
      )}
      {allCols.length > 1 && (
        <ColumnPicker
          // Those added are ticked where they were added, so the menu doesn't move under the pointer adding one.
          columns={allCols.flatMap((c, i) => (picks.isAdded(c) ? [] : [{ id: String(i), label: c.header, shown: picks.isShown(c), locked: i === 0 }]))}
          changed={picks.changed}
          onToggle={(id) => picks.toggle(allCols[Number(id)])}
          onReset={picks.reset}
          add={addable}
          onAdd={(field, keys) => picks.setAdded(field as MetadataField, keys)}
        />
      )}
    </>
  )

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {list.data && !list.isError && <PartialErrorBanner errors={list.data.errors} className={edge && !edge.page ? "mx-4 w-auto" : undefined} />}
      <DataTable
        rows={rows}
        total={filtering || filterWhere?.length ? all.length : undefined}
        columns={dataColumns}
        getRowId={rowKey}
        loading={list.isPending}
        error={
          !list.isError ? undefined : (list.error as { status?: number }).status === 404 ? (
            // A list only 404s when the cluster doesn't serve the type, which a fan-out skips too: not a failure.
            <EmptyState icon="package" title="Not installed" description={`${query.cluster} doesn't serve ${typeName(query.uncoveredBy ?? query)}.`} />
          ) : (
            <ErrorState error={list.error} />
          )
        }
        empty={<EmptyState icon="search" title={filtering ? "Nothing matches the active filters" : (emptyText ?? "Nothing here")} description={emptyText && !filtering ? undefined : query.namespace ? `No ${any ? "objects" : query.resource} in ${splitNamespaces(query.namespace).join(", ")}.` : `No ${any ? "objects" : query.resource} match.`} />}
        pageSize={pageSize}
        fill={fill}
        group={grouping}
        initialSearch={initialSearch}
        searchText={search ? (o) => [o.metadata.name, o.metadata.namespace, o.$cluster, ...cols.filter((c) => !usageField(c.path)).map((c) => valueText(c, columnText(c, o)))].join(" ") : undefined}
        selectedId={details ? (opened && rowKey(opened)) : selectedKey}
        onSelect={details ? select : selectable && onSelect ? (o, reason) => onSelect(o && withoutNewest(o), reason) : undefined}
        onRowsChange={rowsChanged}
        onListedChange={onListed}
        defaultSort={defaultSort}
        keyboardNav
        detailsOpen={details ? showPanel && !!opened : detailsOpen}
        onCloseDetails={details ? closePanel : onCloseDetails}
        toolbar={
          <>
            {toolbar}
            {/* Shown while the toolbar has room for them; else they are submenus of the "…". */}
            <div ref={menusRef} className="hidden items-center gap-2 @min-[28rem]/toolbar:flex">
              {toolbarMenus}
            </div>
            <TableMenu
              name={exportName}
              data={exportData}
              command={command}
              menus={toolbarMenus}
              menusShown={menusShown}
              menusChanged={filtersDiffer || (groupOptions.length > 0 && groupPref.changed) || (allCols.length > 1 && picks.changed)}
            />
          </>
        }
        filters={
          filtering || pageFilters?.length ? (
            <>
              {!!pageFilters?.length && <PageFilterChips filters={pageFilters} onClear={(id) => onClearPageFilter?.(id)} />}
              <ColumnFilterChips filters={columnFilters} onChange={pick} />
            </>
          ) : undefined
        }
        rowActions={rowActions}
        flashOf={flashOf}
      />
      {details && (
        <ResourceDetailSheet
          objRef={showPanel && opened ? { ...query, ...typeOfRow(query, discovery.data, opened), cluster: opened.$cluster, namespace: opened.metadata.namespace, name: opened.metadata.name } : undefined}
          nav={nav}
          onClose={closePanel}
        />
      )}
    </div>
  )
}
