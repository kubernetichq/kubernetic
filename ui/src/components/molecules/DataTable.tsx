import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { SearchInput } from "./SearchInput"

export interface DataColumn<T> {
  id: string
  header: ReactNode
  cell: (row: T) => ReactNode
  align?: "left" | "right"
  /** Enables sorting on this column. */
  sortValue?: (row: T) => string | number | undefined
  className?: string
}

export interface DataTableProps<T> {
  rows: T[]
  columns: DataColumn<T>[]
  getRowId: (row: T) => string
  loading?: boolean
  /** Rendered instead of rows (e.g. an ErrorState). */
  error?: ReactNode
  empty?: ReactNode
  pageSize?: number
  /** Adds a search box; rows match when this text contains the query. */
  searchText?: (row: T) => string
  selectedId?: string
  onSelect?: (row: T | undefined) => void
  /** Called with the rows in display order (searched and sorted, all pages). */
  onRowsChange?: (rows: T[]) => void
  rowActions?: (row: T) => ReactNode
  toolbar?: ReactNode
  className?: string
}

/** A dense, sortable, paginated table. Knows nothing about Kubernetes. */
export function DataTable<T>({
  rows,
  columns,
  getRowId,
  loading,
  error,
  empty,
  pageSize = 10,
  searchText,
  selectedId,
  onSelect,
  onRowsChange,
  rowActions,
  toolbar,
  className,
}: DataTableProps<T>) {
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 } | undefined>()
  const [page, setPage] = useState(0)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    let out = q && searchText ? rows.filter((r) => searchText(r).toLowerCase().includes(q)) : rows
    const col = sort && columns.find((c) => c.id === sort.id)
    if (col?.sortValue) {
      out = [...out].sort((a, b) => {
        const x = col.sortValue!(a)
        const y = col.sortValue!(b)
        if (x === y) return 0
        if (x === undefined) return 1
        if (y === undefined) return -1
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort!.dir
      })
    }
    return out
  }, [rows, query, searchText, sort, columns])

  useEffect(() => {
    onRowsChange?.(filtered)
  }, [filtered, onRowsChange])

  // Follow a selection made from outside (e.g. a details panel's prev/next) onto its page.
  useEffect(() => {
    const i = selectedId === undefined ? -1 : filtered.findIndex((r) => getRowId(r) === selectedId)
    if (i >= 0) setPage(Math.floor(i / pageSize))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages - 1)
  const visible = filtered.slice(current * pageSize, current * pageSize + pageSize)
  const colCount = columns.length + (rowActions ? 1 : 0)

  const toggleSort = (id: string) =>
    setSort((s) => (s?.id !== id ? { id, dir: 1 } : s.dir === 1 ? { id, dir: -1 } : undefined))

  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      {(searchText || toolbar) && (
        <div className="flex items-center gap-2">
          {searchText && (
            <SearchInput
              value={query}
              onChange={(v) => {
                setQuery(v)
                setPage(0)
              }}
              className="max-w-xs"
            />
          )}
          <div className="ml-auto flex items-center gap-2">{toolbar}</div>
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border">
        <Table className="text-[13px]">
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => (
                <TableHead
                  key={c.id}
                  className={cn("h-8 text-xs font-medium whitespace-nowrap text-muted-foreground", c.align === "right" && "text-right", c.className)}
                  aria-sort={sort?.id === c.id ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
                >
                  {c.sortValue ? (
                    <button type="button" onClick={() => toggleSort(c.id)} className="inline-flex items-center gap-1 hover:text-foreground">
                      {c.header}
                      {sort?.id === c.id && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                    </button>
                  ) : (
                    c.header
                  )}
                </TableHead>
              ))}
              {rowActions && <TableHead className="h-8 w-px" />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {error ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={colCount} className="p-0">
                  {error}
                </TableCell>
              </TableRow>
            ) : loading ? (
              Array.from({ length: Math.min(pageSize, 5) }).map((_, i) => (
                <TableRow key={i} className="hover:bg-transparent">
                  {Array.from({ length: colCount }).map((__, j) => (
                    <TableCell key={j} className="py-2">
                      <Skeleton className="h-4 w-full max-w-32" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : visible.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={colCount} className="p-0">
                  {empty ?? <p className="py-8 text-center text-sm text-muted-foreground">{query ? `Nothing matches “${query}”.` : "No items."}</p>}
                </TableCell>
              </TableRow>
            ) : (
              visible.map((row) => {
                const id = getRowId(row)
                const selected = selectedId === id
                return (
                  <TableRow
                    key={id}
                    data-state={selected ? "selected" : undefined}
                    className={cn(onSelect && "cursor-pointer", selected && "bg-primary/5 shadow-[inset_2px_0_0_var(--primary)]")}
                    onClick={onSelect ? (e) => {
                      if ((e.target as HTMLElement).closest("a,button,[role=menuitem]")) return
                      onSelect(selected ? undefined : row)
                    } : undefined}
                    aria-selected={onSelect ? selected : undefined}
                  >
                    {columns.map((c) => (
                      <TableCell key={c.id} className={cn("max-w-md py-1.5 align-middle", c.align === "right" && "text-right tabular-nums", c.className)}>
                        {c.cell(row)}
                      </TableCell>
                    ))}
                    {rowActions && <TableCell className="w-px py-1 text-right whitespace-nowrap">{rowActions(row)}</TableCell>}
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
      {!error && !loading && filtered.length > pageSize && (
        <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {current * pageSize + 1}–{Math.min(filtered.length, (current + 1) * pageSize)} of {filtered.length}
          </span>
          <Button variant="ghost" size="icon-xs" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  )
}
