import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { KeyboardHints, type KeyHint } from "./KeyboardHints"
import { SearchInput } from "./SearchInput"
import { focusTable, shouldClaimFocus, useTableRing } from "./tableFocus"

export interface DataColumn<T> {
  id: string
  header: ReactNode
  /** What the column shows: on hovering its header, which is underlined dotted to say so. */
  description?: ReactNode
  cell: (row: T) => ReactNode
  align?: "left" | "right"
  /** Enables sorting on this column. */
  sortValue?: (row: T) => string | number | undefined
  className?: string
}

/** Why a row became the selected one: the user asked for it, or moved onto it. */
export type SelectReason = "activate" | "browse"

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
  onSelect?: (row: T | undefined, reason: SelectReason) => void
  /** Called with the rows in display order (searched and sorted, all pages). */
  onRowsChange?: (rows: T[]) => void
  rowActions?: (row: T) => ReactNode
  /** A details panel is showing the selected row; the actions shortcut steps aside for it. */
  detailsOpen?: boolean
  /** Closes that panel and leaves the row selected. Its presence means the table has a panel. */
  onCloseDetails?: () => void
  /** Walks its rows with the keyboard. Defaults to tables whose rows do something. */
  keyboardNav?: boolean
  toolbar?: ReactNode
  /** Controls that narrow the rows, beside the search box. */
  filters?: ReactNode
  className?: string
}

/** A dense, sortable, paginated, keyboard-navigable table. Knows nothing about Kubernetes. */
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
  detailsOpen,
  onCloseDetails,
  keyboardNav,
  toolbar,
  filters,
  className,
}: DataTableProps<T>) {
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 } | undefined>()
  const [page, setPage] = useState(0)
  // Index into `filtered` of the row the roving tabindex sits on.
  const [active, setActive] = useState(0)
  const [showHints, setShowHints] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const wantFocus = useRef(false)
  const claimed = useRef(false)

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
    if (i >= 0) {
      setPage(Math.floor(i / pageSize))
      setActive(i)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages - 1)
  const visible = filtered.slice(current * pageSize, current * pageSize + pageSize)
  const colCount = columns.length + (rowActions ? 1 : 0)
  // Navigable tables hold their place in the page's table order even while loading.
  // A list of rows is worth walking whether or not the rows do anything.
  const interactive = keyboardNav ?? !!(onSelect || rowActions)
  const navigable = interactive && !loading && !error && visible.length > 0

  const siblingTables = useTableRing(navigable) > 1

  // Keep the roving tabindex on a row that exists after searching, sorting or paging.
  const clampedActive = Math.min(Math.max(active, current * pageSize), current * pageSize + visible.length - 1)

  // Arriving on a page puts the keyboard in its first table, once its rows are there.
  useEffect(() => {
    if (!navigable || claimed.current) return
    claimed.current = true
    if (shouldClaimFocus(rootRef.current)) focusTable(rootRef.current ?? undefined, { preventScroll: true })
  }, [navigable])

  // Move focus onto the active row once it has rendered (it may be on a new page).
  useLayoutEffect(() => {
    if (!wantFocus.current) return
    wantFocus.current = false
    bodyRef.current?.querySelector<HTMLElement>(`[data-row-index="${clampedActive}"]`)?.focus()
  }, [clampedActive])

  const focusRow = useCallback(
    (index: number) => {
      const next = Math.max(0, Math.min(filtered.length - 1, index))
      setActive(next)
      setPage(Math.floor(next / pageSize))
      wantFocus.current = true
      // With a row already selected, moving the focus browses: the detail follows.
      if (selectedId !== undefined) onSelect?.(filtered[next], "browse")
    },
    [filtered, pageSize, selectedId, onSelect],
  )

  /**
   * Space or a click on a row. The ladder is: open the row, close its
   * panel but keep it selected, then open it again — and with no panel at all,
   * the second activation deselects.
   */
  const activate = (row: T) => {
    if (selectedId !== getRowId(row)) return onSelect?.(row, "activate")
    if (detailsOpen) return onCloseDetails?.()
    if (onCloseDetails) return onSelect?.(row, "activate")
    onSelect?.(undefined, "activate")
  }

  /** The link a row goes to on Enter: its first one within the app (the name, usually). */
  const rowLink = (index: number) =>
    bodyRef.current?.querySelector<HTMLAnchorElement>(`[data-row-index="${index}"] a[href]:not([target=_blank])`) ?? undefined

  // Whether the focused row has a link, for the Enter hint: only the rendered cells know.
  const [activeHasLink, setActiveHasLink] = useState(false)
  useLayoutEffect(() => {
    setActiveHasLink(navigable && !!rowLink(clampedActive))
  })

  const openActions = (index: number) => {
    const trigger = bodyRef.current?.querySelector<HTMLElement>(`[data-row-index="${index}"] [data-row-actions] button`)
    if (!trigger) return
    trigger.focus()
    // A menu trigger opens on pointerdown, so a synthetic click does nothing: send the key instead.
    if (trigger.getAttribute("aria-haspopup")) trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    else trigger.click()
  }

  const onRowKeyDown = (e: KeyboardEvent<HTMLTableRowElement>, index: number, row: T) => {
    // An open menu renders in a portal, but React still bubbles its keys through
    // the row that owns it. While it is up, every key is the menu's.
    if (!e.currentTarget.contains(e.target as Node)) return
    // Let controls inside a cell (links, buttons, menus) keep their own keys.
    const onRowItself = (e.target as HTMLElement).dataset.rowIndex !== undefined
    // A key the table acts on is the table's alone: it reaches no global handler.
    const take = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    // ⌘← / ⌘→ go back and forward, not a page of rows.
    if ((e.metaKey || e.ctrlKey) && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return
    switch (e.key) {
      case "Tab": {
        // Tab walks the rows like the arrows do, rather than the controls inside
        // them; at either end it falls through so the focus can leave the table.
        const step = index + (e.shiftKey ? -1 : 1)
        if (step < 0 || step >= filtered.length) break
        take()
        focusRow(step)
        break
      }
      case "ArrowDown":
        take()
        focusRow(index + 1)
        break
      case "ArrowUp":
        take()
        focusRow(index - 1)
        break
      case "Home":
        take()
        focusRow(0)
        break
      case "End":
        take()
        focusRow(filtered.length - 1)
        break
      case "PageDown":
      case "ArrowRight":
        take()
        focusRow((current + 1) * pageSize)
        break
      case "PageUp":
      case "ArrowLeft":
        take()
        focusRow((current - 1) * pageSize)
        break
      case "Enter": {
        if (!onRowItself) break
        const link = rowLink(index)
        if (link) {
          take()
          link.click()
        } else if (onSelect) {
          take()
          activate(row)
        }
        break
      }
      case " ":
        if (!onRowItself || !onSelect) break
        take()
        activate(row)
        break
      case "Escape":
        take()
        // Escape steps out: from a control in a cell back to the row, then out of the row.
        if (!onRowItself) {
          const rowEl = e.currentTarget
          rowEl.focus()
          // A menu that is closing restores focus to its trigger afterwards; take it back.
          requestAnimationFrame(() => rowEl.focus())
        } else if (detailsOpen) onCloseDetails?.()
        else if (selectedId !== undefined) onSelect?.(undefined, "activate")
        else e.currentTarget.blur()
        break
      case "a":
      case "A":
        // With the panel open the menu would open behind it, out of reach.
        if (!onRowItself || detailsOpen || e.metaKey || e.ctrlKey) break
        take()
        openActions(index)
        break
      case "F10":
        if (!e.shiftKey || detailsOpen) break
        take()
        openActions(index)
        break
      case "ContextMenu":
        if (detailsOpen) break
        take()
        openActions(index)
        break
    }
  }

  const hints = useMemo<KeyHint[]>(() => {
    const out: KeyHint[] = [{ keys: ["↑", "↓"], label: "navigate" }]
    if (filtered.length > pageSize) out.push({ keys: ["←", "→"], label: "page" })
    if (onSelect) out.push({ keys: ["Space"], label: detailsOpen ? "close" : "select" })
    if (activeHasLink) out.push({ keys: ["Enter"], label: "go to" })
    else if (onSelect) out.push({ keys: ["Enter"], label: detailsOpen ? "close" : "select" })
    if (detailsOpen) out.push({ keys: ["F"], label: "full screen" })
    if (rowActions && !detailsOpen) out.push({ keys: ["A"], label: "actions" })
    if (siblingTables) out.push({ keys: ["T"], label: "next table" })
    out.push({ keys: ["Esc"], label: detailsOpen ? "close" : selectedId ? "clear selection" : "leave table" })
    return out
  }, [filtered.length, pageSize, onSelect, activeHasLink, rowActions, selectedId, siblingTables, detailsOpen])

  const toggleSort = (id: string) =>
    setSort((s) => (s?.id !== id ? { id, dir: 1 } : s.dir === 1 ? { id, dir: -1 } : undefined))

  return (
    <div
      ref={rootRef}
      data-keyboard-table={interactive ? "" : undefined}
      // Marks the table whose row the panel is showing, so closing it returns here.
      data-details-open={detailsOpen ? "" : undefined}
      className={cn("flex min-w-0 flex-col gap-2", className)}
      onFocus={(e) => setShowHints(!!bodyRef.current?.contains(e.target as Node))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setShowHints(false)
      }}
    >
      {(searchText || toolbar || filters) && (
        <div className="flex items-center gap-2">
          {searchText && (
            <SearchInput
              value={query}
              onChange={(v) => {
                setQuery(v)
                setPage(0)
              }}
              // Small until it is used: it widens while focused or holding text, leaving the row to the filters.
              // In a narrow card it gives way, so the toolbar's buttons stay inside.
              className={cn("min-w-24 shrink transition-[width] duration-150", query ? "w-80" : "w-44 focus-within:w-80")}
            />
          )}
          {/* More than fits scrolls sideways, so the toolbar keeps to one line. */}
          {filters && <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">{filters}</div>}
          <div className="ml-auto flex shrink-0 items-center gap-2">{toolbar}</div>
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
                  <HeaderHint description={c.description}>
                    {c.sortValue ? (
                      <button type="button" onClick={() => toggleSort(c.id)} className="inline-flex items-center gap-1 hover:text-foreground">
                        <HeaderLabel described={!!c.description}>{c.header}</HeaderLabel>
                        {sort?.id === c.id && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                      </button>
                    ) : (
                      <span tabIndex={c.description ? 0 : undefined}>
                        <HeaderLabel described={!!c.description}>{c.header}</HeaderLabel>
                      </span>
                    )}
                  </HeaderHint>
                </TableHead>
              ))}
              {rowActions && <TableHead className="h-8 w-px" />}
            </TableRow>
          </TableHeader>
          <TableBody ref={bodyRef}>
            {error ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={colCount} className="p-0 whitespace-normal">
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
                <TableCell colSpan={colCount} className="p-0 whitespace-normal">
                  {empty ?? <p className="py-8 text-center text-sm text-muted-foreground">{query ? `Nothing matches “${query}”.` : "No items."}</p>}
                </TableCell>
              </TableRow>
            ) : (
              visible.map((row, i) => {
                const id = getRowId(row)
                const index = current * pageSize + i
                const selected = selectedId === id
                return (
                  <TableRow
                    key={id}
                    data-state={selected ? "selected" : undefined}
                    data-row-index={navigable ? index : undefined}
                    tabIndex={navigable ? (index === clampedActive ? 0 : -1) : undefined}
                    onKeyDown={navigable ? (e) => onRowKeyDown(e, index, row) : undefined}
                    onFocus={navigable ? () => setActive(index) : undefined}
                    className={cn(
                      onSelect && "cursor-pointer",
                      selected && "bg-primary/5 shadow-[inset_2px_0_0_var(--primary)]",
                      navigable && "outline-none focus:bg-accent/60 focus:shadow-[inset_2px_0_0_var(--ring)]",
                    )}
                    onClick={onSelect ? (e) => {
                      if ((e.target as HTMLElement).closest("a,button,[role=menuitem]")) return
                      setActive(index)
                      // Clicking a row hands it the keyboard too, so Esc and the arrows carry on from here.
                      if (navigable) e.currentTarget.focus()
                      activate(row)
                    } : undefined}
                    aria-selected={onSelect ? selected : undefined}
                  >
                    {columns.map((c) => (
                      <TableCell key={c.id} className={cn("max-w-md py-1.5 align-middle", c.align === "right" && "text-right tabular-nums", c.className)}>
                        {c.cell(row)}
                      </TableCell>
                    ))}
                    {rowActions && (
                      <TableCell className="w-px py-1 text-right whitespace-nowrap">
                        <span data-row-actions>{rowActions(row)}</span>
                      </TableCell>
                    )}
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>
      {(navigable && showHints) || (!error && !loading && filtered.length > pageSize) ? (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          {/* One line of them: a hint the table is too narrow for wraps to a second, which is cut off. */}
          {navigable && showHints && <KeyboardHints hints={hints} className="h-5 min-w-0 flex-1 overflow-hidden" />}
          {!error && !loading && filtered.length > pageSize && (
            <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">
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
      ) : null}
    </div>
  )
}

/** A header that says what its column shows, on hover or focus. Above it, clear of the rows. */
function HeaderHint({ description, children }: { description?: ReactNode; children: ReactNode }) {
  if (!description) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" className="font-normal whitespace-normal">
        {description}
      </TooltipContent>
    </Tooltip>
  )
}

/** Underlined dotted when its column has a description to hover. */
function HeaderLabel({ described, children }: { described: boolean; children: ReactNode }) {
  return <span className={cn(described && "underline decoration-muted-foreground/50 decoration-dotted underline-offset-4")}>{children}</span>
}
