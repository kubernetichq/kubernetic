import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual"
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react"
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { pageContent, roomBelow } from "@/lib/frame"
import { cn } from "@/lib/utils"
import { SearchInput } from "./SearchInput"
import type { Flash } from "./useFlashes"
import { CARD_INNER_BOTTOM, CARD_INNER_TOP, useCardEdge } from "./cardEdge"
import { TableCount, useReportCount } from "./tableCount"
import { SEARCH_KEY, TABLE_ROOT, useSearchKey, useTableRing } from "./tableFocus"

export interface DataColumn<T> {
  id: string
  header: ReactNode
  /** What the column shows: on hovering its header, which is underlined dotted to say so. */
  description?: ReactNode
  cell: (row: T) => ReactNode
  align?: "left" | "right"
  /** Enables sorting on this column. */
  sortValue?: (row: T) => string | number | undefined
  /** Rows that go under the others whichever way it is sorted, in order among themselves; over those with no value. */
  sortLast?: (row: T) => boolean
  /** Takes the width the others leave, which is the first column's otherwise: for long text, cut only where that ends (`TruncatedText`, `max-w-full`). */
  grow?: boolean
  className?: string
}

/** A `grow` column's cells: `max-w-0` keeps their text from widening the table. */
const GROW = "w-full max-w-0 min-w-64"

export interface Sort {
  id: string
  dir: 1 | -1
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
  /** How many rows tall it is: more scroll inside it, under a header that stays. */
  pageSize?: number
  /** As tall as the screen leaves it, whatever `pageSize` says: the page doesn't scroll, the table does (a list screen). */
  fill?: boolean
  /** Adds a search box; rows match when this text contains the query. */
  searchText?: (row: T) => string
  /** What the search box starts with. */
  initialSearch?: string
  selectedId?: string
  onSelect?: (row: T | undefined, reason: SelectReason) => void
  /** Called with the rows in display order (searched and sorted, all of them). */
  onRowsChange?: (rows: T[]) => void
  /** Called with every row the table lists, in its order: those of folded groups too (what an export takes). */
  onListedChange?: (rows: T[]) => void
  rowActions?: (row: T) => ReactNode
  /** What just changed of a row, which flashes once (`useFlashes`): the same function from one render to the next. */
  flashOf?: (row: T) => Flash | undefined
  /** A details panel is showing the selected row; the actions shortcut steps aside for it. */
  detailsOpen?: boolean
  /** Closes that panel and leaves the row selected. Its presence means the table has a panel. */
  onCloseDetails?: () => void
  /** What it is sorted by until the viewer sorts it: a column's `id`, 1 ascending, -1 descending. Default: `rows` as they come. */
  defaultSort?: Sort
  /** Walks its rows with the keyboard. Defaults to tables whose rows do something. */
  keyboardNav?: boolean
  toolbar?: ReactNode
  /** Controls that narrow the rows, beside the search box. */
  filters?: ReactNode
  /** While those narrow `rows`: how many there were before. The count then says how many are shown of it. */
  total?: number
  /** Groups the rows under a header per value, as Notion's do (`RowGrouping`). */
  group?: RowGrouping<T>
  className?: string
}

/**
 * Rows grouped by a value each has (`key`, `""` for none), a header per
 * value, in its order, with how many rows it holds: clicking it folds them
 * away, and back. Rows keep their order within a group. `id` says which
 * grouping it is: another unfolds every group.
 */
export interface RowGrouping<T> {
  id: string
  key: (row: T) => string
  /** What a group's header shows, by its key and its first row. Default: the key, "None" for `""`. */
  label?: (key: string, first: T) => ReactNode
}

/** A line of a grouped table: a group's header, or a row (its index among those shown). */
type Line<T> = { group: { key: string; count: number; first: T; folded: boolean } } | { row: number }

const NO_KEYS: ReadonlySet<string> = new Set()

/** A row's height until it is measured: a line of text at the table's padding. */
const ROW_ESTIMATE = 33

/** The least a `fill` table is, rows and header: a screen with less room than this scrolls instead. */
const FILL_MIN_HEIGHT = 240

/**
 * How tall `ref` can be with the page not scrolling (`roomBelow`), measured
 * again as the screen or the page around it changes size.
 */
function useFillHeight(ref: RefObject<HTMLElement | null>, enabled: boolean): number | undefined {
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    const el = ref.current
    if (!enabled || !el) return setHeight(undefined)
    const measure = () => {
      const next = Math.round(el.offsetHeight + roomBelow(el))
      setHeight((h) => (h !== undefined && Math.abs(h - next) < 1 ? h : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(pageContent())
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [ref, enabled])
  return height
}

/**
 * A dense, sortable, keyboard-navigable table. Knows nothing about Kubernetes.
 * It is `pageSize` rows tall and scrolls the rest, rendering only the rows in
 * view, and the focused and selected ones wherever they are: the keyboard and
 * the details panel find those two in the DOM (`tableFocus.ts`).
 */
export function DataTable<T>({
  rows,
  columns,
  getRowId,
  loading,
  error,
  empty,
  pageSize = 10,
  fill,
  searchText,
  initialSearch = "",
  selectedId,
  onSelect,
  onRowsChange,
  onListedChange,
  rowActions,
  flashOf,
  detailsOpen,
  onCloseDetails,
  defaultSort,
  keyboardNav,
  toolbar,
  filters,
  total: unfiltered,
  group,
  className,
}: DataTableProps<T>) {
  const [query, setQuery] = useState(initialSearch)
  const [picked, setPicked] = useState<Sort>()
  const sort = picked ?? defaultSort
  const { id: sortId, dir: sortDir } = sort ?? {}
  // Index into `visible` of the row the roving tabindex sits on.
  const [active, setActive] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const headRef = useRef<HTMLTableSectionElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const wantFocus = useRef(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    let out = q && searchText ? rows.filter((r) => searchText(r).toLowerCase().includes(q)) : rows
    const col = sortId === undefined ? undefined : columns.find((c) => c.id === sortId)
    if (col?.sortValue) {
      out = [...out].sort((a, b) => {
        const x = col.sortValue!(a)
        const y = col.sortValue!(b)
        if (x === y) return 0
        if (x === undefined) return 1
        if (y === undefined) return -1
        const last = Number(col.sortLast?.(a) ?? false) - Number(col.sortLast?.(b) ?? false)
        if (last) return last
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sortDir!
      })
    }
    return out
  }, [rows, query, searchText, sortId, sortDir, columns])

  // Grouped, the groups folded away, by the grouping they were folded in.
  const [folded, setFolded] = useState<{ id?: string; keys: ReadonlySet<string> }>({ keys: NO_KEYS })
  const foldedKeys = group && folded.id === group.id ? folded.keys : NO_KEYS
  const groupId = group?.id
  const toggleGroup = useCallback(
    (key: string) =>
      setFolded((f) => {
        const keys = new Set(f.id === groupId ? f.keys : [])
        if (!keys.delete(key)) keys.add(key)
        return { id: groupId, keys }
      }),
    [groupId],
  )
  const groups = useMemo(() => {
    if (!group) return undefined
    const by = new Map<string, T[]>()
    for (const r of filtered) {
      const k = group.key(r)
      const rows = by.get(k)
      if (rows) rows.push(r)
      else by.set(k, [r])
    }
    // As a column's values are listed to filter by: none last.
    return [...by]
      .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })))
      .map(([key, rows]) => ({ key, rows }))
  }, [filtered, group])
  // The rows shown, in order: what the keyboard walks and the details panel steps through.
  // Grouped, each group's, but those folded away.
  const visible = useMemo(() => (groups ? groups.flatMap((g) => (foldedKeys.has(g.key) ? [] : g.rows)) : filtered), [groups, foldedKeys, filtered])
  // Grouped, the lines drawn: each group's header and its rows; `lineOf` a row's line.
  const { lines, lineOf } = useMemo(() => {
    if (!groups) return { lines: undefined, lineOf: undefined }
    const lines: Line<T>[] = []
    const lineOf: number[] = []
    for (const g of groups) {
      const isFolded = foldedKeys.has(g.key)
      lines.push({ group: { key: g.key, count: g.rows.length, first: g.rows[0], folded: isFolded } })
      if (isFolded) continue
      for (let i = 0; i < g.rows.length; i++) {
        lineOf.push(lines.length)
        lines.push({ row: lineOf.length - 1 })
      }
    }
    return { lines, lineOf }
  }, [groups, foldedKeys])
  const lineIndex = useCallback((i: number) => (i < 0 ? -1 : lineOf ? (lineOf[i] ?? -1) : i), [lineOf])

  useEffect(() => {
    onRowsChange?.(visible)
  }, [visible, onRowsChange])
  const listed = useMemo(() => (groups ? groups.flatMap((g) => g.rows) : filtered), [groups, filtered])
  useEffect(() => {
    onListedChange?.(listed)
  }, [listed, onListedChange])

  const colCount = columns.length + (rowActions ? 1 : 0)
  // Navigable tables hold their place in the page's table order even while loading.
  // A list of rows is worth walking whether or not the rows do anything.
  const interactive = keyboardNav ?? !!(onSelect || rowActions)
  const showRows = !loading && !error && filtered.length > 0
  const navigable = interactive && showRows
  // How many rows it has goes beside the title above it; with none, the table says it itself.
  // Filtered (here by the search, or by the caller's filters): how many of how many.
  const count = !loading && !error ? filtered.length : undefined
  const total = unfiltered ?? (query.trim() && searchText ? rows.length : undefined)
  const titled = useReportCount(count, count === undefined ? undefined : total)
  const hasToolbar = !!(searchText || toolbar || filters)
  // In a card, or a screen that is this table, it runs to the edges: a line under what is above it, no border of its own.
  const edge = useCardEdge()
  const inCard = !!edge && !edge.page
  const lineAbove = !!edge && (edge.above || hasToolbar)

  useTableRing(navigable)
  // "/" focuses the search box: this table's, while the focus or the pointer is in it.
  const searchTarget = useSearchKey(!!searchText, rootRef)

  // Keep the roving tabindex on a row that exists after searching, sorting or folding.
  const clampedActive = Math.min(Math.max(active, 0), visible.length - 1)
  const selectedIndex = useMemo(
    () => (selectedId === undefined ? -1 : visible.findIndex((r) => getRowId(r) === selectedId)),
    [visible, selectedId, getRowId],
  )

  // Rendered besides the rows in view: the focused row and the selected one.
  // A new extractor is what tells the virtualizer they changed.
  const keptActive = navigable ? lineIndex(clampedActive) : -1
  const keptSelected = lineIndex(selectedIndex)
  const rangeExtractor = useCallback(
    (range: Range) =>
      [...new Set([...defaultRangeExtractor(range), keptActive, keptSelected])].filter((i) => i >= 0 && i < range.count).sort((a, b) => a - b),
    [keptActive, keptSelected],
  )
  // The header stays at the top of the scroller, over the rows under it.
  const [headHeight, setHeadHeight] = useState(ROW_ESTIMATE)
  useLayoutEffect(() => {
    const h = headRef.current?.offsetHeight
    if (h && h !== headHeight) setHeadHeight(h)
  })
  const virtualizer = useVirtualizer({
    count: showRows ? (lines?.length ?? visible.length) : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_ESTIMATE,
    getItemKey: (i) => {
      const line = lines?.[i]
      if (line && "group" in line) return `\0group\0${line.group.key}`
      return getRowId(visible[line ? line.row : i])
    },
    // A screenful each side, so columns sized by their content shift less while scrolling.
    overscan: pageSize,
    rangeExtractor,
    scrollPaddingStart: headHeight,
  })
  const items = virtualizer.getVirtualItems()
  // `pageSize` rows tall as they measure, under the header (and the border), but
  // never taller than the screen leaves it under the top bar and its toolbar:
  // a scroller longer than the screen would hide its own end.
  // A `fill` table is as tall as the screen leaves it instead, however few its rows: its sideways
  // scrollbar stays at the bottom of the screen, never under the last row.
  const rowsHeight = headHeight + (virtualizer.measurementsCache[pageSize - 1]?.end ?? pageSize * ROW_ESTIMATE) + 2
  const fillHeight = useFillHeight(scrollRef, !!fill)
  const scrollerSize = fillHeight !== undefined ? { height: Math.max(FILL_MIN_HEIGHT, fillHeight) } : { maxHeight: `min(${rowsHeight}px, calc(var(--screen-svh) - 9rem))` }

  // Follow a selection made from outside (e.g. a details panel's prev/next) into view.
  useEffect(() => {
    if (selectedIndex < 0) return
    setActive(selectedIndex)
    virtualizer.scrollToIndex(lineIndex(selectedIndex))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  // Move focus onto the active row once it has rendered (it may have been out of view).
  useLayoutEffect(() => {
    if (!wantFocus.current) return
    wantFocus.current = false
    bodyRef.current?.querySelector<HTMLElement>(`[data-row-index="${clampedActive}"]`)?.focus()
  }, [clampedActive])

  const focusRow = useCallback(
    (index: number) => {
      if (!visible.length) return
      const next = Math.max(0, Math.min(visible.length - 1, index))
      setActive(next)
      virtualizer.scrollToIndex(lineIndex(next))
      wantFocus.current = true
      // With a row already selected, moving the focus browses: the detail follows.
      if (selectedId !== undefined) onSelect?.(visible[next], "browse")
    },
    [visible, virtualizer, lineIndex, selectedId, onSelect],
  )

  /**
   * Space on a row, or a click where no details panel is. The ladder is: open the row, close its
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
        if (step < 0 || step >= visible.length) break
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
        focusRow(visible.length - 1)
        break
      case "PageDown":
      case "ArrowRight":
        take()
        focusRow(index + pageSize)
        break
      case "PageUp":
      case "ArrowLeft":
        take()
        focusRow(index - pageSize)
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

  // What a row does, read when it happens: the same object every render, so rows
  // that didn't change aren't rendered again as the table scrolls.
  const latest = useRef<RowHandlers<T>>(undefined!)
  latest.current = {
    keyDown: onRowKeyDown,
    focus: setActive,
    click: (e, index, row) => {
      if ((e.target as HTMLElement).closest("a,button,[role=menuitem]")) return
      setActive(index)
      // Clicking a row hands it the keyboard too, so Esc and the arrows carry on from here.
      if (navigable) e.currentTarget.focus()
      // A table with a details panel opens it on Space alone: a click selects the row, and the panel, if open, follows it.
      if (onCloseDetails) onSelect?.(row, "browse")
      else activate(row)
    },
  }
  const [handlers] = useState<RowHandlers<T>>(() => ({
    keyDown: (...a) => latest.current.keyDown(...a),
    focus: (...a) => latest.current.focus(...a),
    click: (...a) => latest.current.click(...a),
  }))

  const toggleSort = (id: string) =>
    // Ascending, descending, then as at first: by the column it is at first sorted by, that is ascending again.
    setPicked(sort?.id !== id ? { id, dir: 1 } : sort.dir === 1 ? { id, dir: -1 } : id === defaultSort?.id ? { id, dir: 1 } : undefined)

  return (
    <div
      ref={rootRef}
      {...{ [TABLE_ROOT]: "" }}
      data-keyboard-table={interactive ? "" : undefined}
      // Marks the table whose row the panel is showing, so closing it returns here.
      data-details-open={detailsOpen ? "" : undefined}
      // On a screen, down past the page's padding to its card's bottom: `roomBelow` counts that padding as room, so a `fill` table takes it.
      className={cn("flex min-w-0 flex-col gap-2", edge && "gap-3", edge?.page && "-mb-4 md:-mb-6", className)}
    >
      {hasToolbar && (
        // A container (`@container/toolbar`): what it holds is a few things, and a toolbar too narrow moves its menus into its "…".
        <div className={cn("@container/toolbar flex items-center gap-2", inCard && "px-4", inCard && !edge.above && "pt-3")}>
          {searchText && (
            <SearchInput
              value={query}
              onChange={(v) => {
                setQuery(v)
                scrollRef.current?.scrollTo({ top: 0 })
              }}
              // Only on the box "/" goes to now: with several tables, it says which.
              shortcut={searchTarget ? SEARCH_KEY : undefined}
              // Esc leaves the box (the query kept) for nothing in particular: no row takes the focus, which would
              // look selected. It goes no further: not up a screen, nor closing a panel. T or a click reaches the rows.
              onKeyDown={(e) => {
                if (e.key !== "Escape") return
                e.preventDefault()
                e.stopPropagation()
                e.currentTarget.blur()
              }}
              // Small until it is used: it widens while focused or holding text, leaving the row to the filters.
              // In a narrow card it gives way, so the toolbar's buttons stay inside.
              className={cn("min-w-24 shrink transition-[width] duration-150", query ? "w-80" : "w-44 focus-within:w-80")}
            />
          )}
          {/* More than fits scrolls sideways, so the toolbar keeps to one line. */}
          {filters && <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">{filters}</div>}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {!titled && <TableCount count={count === undefined ? undefined : { shown: count, total }} />}
            {toolbar}
          </div>
        </div>
      )}
      {/* The scroller itself, both ways: the shadcn Table's own wrapper would scroll sideways and so keep the header from sticking.
          Past either end the wheel goes on to scroll the page: never contain its overscroll. */}
      {/* In a card, its corners are the card's, inside its 1px border; on a screen, past the page's padding to its
          card's sides, whose frame cuts the corners, a card itself: its rows stand on a card wherever it is. Either way
          the outer cells line up with the title and the toolbar. */}
      <div
        ref={scrollRef}
        data-table-scroller
        className={cn(
          // The header's colour, which its scrollbar's room beside it takes too (index.css).
          "overflow-auto [--table-head-bg:color-mix(in_oklab,var(--muted)_40%,var(--surface))]",
          !edge
            ? "rounded-lg border bg-card"
            : edge.page
              ? "-mx-4 border-t bg-card md:-mx-6"
              : cn(CARD_INNER_BOTTOM, lineAbove ? "border-t" : CARD_INNER_TOP),
        )}
        // A `fill` table keeps the screen's height with no rows too (loading, nothing matching, an error).
        // Its scrollbar starts under the header (`--table-head`, index.css).
        style={
          showRows
            ? { ...scrollerSize, scrollPaddingTop: headHeight, ...({ "--table-head": `${headHeight}px` } as React.CSSProperties) }
            : fillHeight !== undefined
              ? scrollerSize
              : undefined
        }
      >
        <table
          data-slot="table"
          className={cn(
            // The first column (the name) takes the room the others' content leaves, as Linear's lists do: the rest
            // keep their width, so as the page's width changes (a panel sliding, the window resized) only the name
            // narrows or widens, and nothing else moves. Spread over every column, each slid at its own pace.
            "w-full caption-bottom text-[13px]",
            !columns.some((c) => c.grow) && "[&_tr>:first-child]:w-full",
            edge && "[&_tr>:first-child]:pl-4 [&_tr>:last-child]:pr-4",
            edge?.page && "md:[&_tr>:first-child]:pl-6 md:[&_tr>:last-child]:pr-6",
          )}
        >
          {/* Opaque, so rows scroll under it: what the table stands on (`--surface`: the card, the page),
              tinted. Collapsed borders don't stick, so the cells draw the line under it. */}
          <TableHeader
            ref={headRef}
            className="sticky top-0 z-10 [&_th]:bg-(--table-head-bg) [&_th]:shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0"
          >
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => (
                <TableHead
                  key={c.id}
                  className={cn("h-8 text-xs font-medium whitespace-nowrap text-muted-foreground", c.align === "right" && "text-right", c.grow && GROW, c.className)}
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
            ) : filtered.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={colCount} className="p-0 whitespace-normal">
                  {empty ?? <p className="py-8 text-center text-sm text-muted-foreground">{query ? `Nothing matches “${query}”.` : "No items."}</p>}
                </TableCell>
              </TableRow>
            ) : (
              // Flat, so a row keeps its element (and the focus) as the rows around it come and go.
              items.flatMap((item, i) => {
                const line = lines?.[item.index]
                // What isn't rendered still takes its room, so the scrollbar is the whole list's.
                const gap = item.start - (i === 0 ? 0 : items[i - 1].end)
                const after = i === items.length - 1 ? virtualizer.getTotalSize() - item.end : 0
                if (line && "group" in line) {
                  const id = String(item.key)
                  return [
                    gap > 0 && <Spacer key={`${id}^`} height={gap} colSpan={colCount} />,
                    <GroupRow
                      key={id}
                      line={item.index}
                      groupKey={line.group.key}
                      label={group?.label ? group.label(line.group.key, line.group.first) : line.group.key || "None"}
                      count={line.group.count}
                      folded={line.group.folded}
                      colSpan={colCount}
                      measure={virtualizer.measureElement}
                      onToggle={toggleGroup}
                    />,
                    after > 0 && <Spacer key={`${id}$`} height={after} colSpan={colCount} />,
                  ].filter(Boolean)
                }
                const index = line ? line.row : item.index
                const row = visible[index]
                const id = getRowId(row)
                const selected = selectedId === id
                return [
                  gap > 0 && <Spacer key={`${id}^`} height={gap} colSpan={colCount} />,
                  <DataRow
                    key={id}
                    row={row}
                    index={index}
                    line={item.index}
                    columns={columns}
                    rowActions={rowActions}
                    flashOf={flashOf}
                    measure={virtualizer.measureElement}
                    selected={selected}
                    navigable={navigable}
                    tabbable={index === clampedActive}
                    selectable={!!onSelect}
                    handlers={handlers}
                  />,
                  after > 0 && <Spacer key={`${id}$`} height={after} colSpan={colCount} />,
                ].filter(Boolean)
              })
            )}
          </TableBody>
        </table>
      </div>
      {/* No title above and no toolbar to say how many there are: under it. */}
      {!titled && !hasToolbar && showRows && (
        <div className={cn("flex items-center gap-3 text-xs text-muted-foreground", edge && "pb-3", inCard && "px-4")}>
          <TableCount count={{ shown: filtered.length, total }} className="ml-auto h-5 leading-5" />
        </div>
      )}
    </div>
  )
}

interface RowHandlers<T> {
  keyDown: (e: KeyboardEvent<HTMLTableRowElement>, index: number, row: T) => void
  focus: (index: number) => void
  click: (e: MouseEvent<HTMLTableRowElement>, index: number, row: T) => void
}

interface DataRowProps<T> {
  row: T
  /** Among the rows shown: what the keyboard walks. */
  index: number
  /** Among the lines drawn, group headers too: what the virtualizer measures. */
  line: number
  columns: DataColumn<T>[]
  rowActions?: (row: T) => ReactNode
  flashOf?: (row: T) => Flash | undefined
  measure: (el: Element | null) => void
  selected: boolean
  navigable: boolean
  /** Holds the roving tabindex. */
  tabbable: boolean
  selectable: boolean
  handlers: RowHandlers<T>
}

/**
 * One row, rendered again only when what it shows changes: scrolling renders
 * the table each frame, and only the rows coming into view are new.
 */
/**
 * Over each cell of a row that just changed, once: it eases in and fades
 * away, as what the changed cells now hold (`changed`) fades in beneath it. Mounted anew (the row sorted
 * elsewhere), it goes on from where it was (`at`). Nothing moves where motion is reduced.
 */
function CellFlash({ at, changed }: { at: number; changed: boolean }) {
  const [since] = useState(() => Date.now() - at)
  const ref = useRef<HTMLSpanElement>(null)
  // By script: what fades in is the cell's own, which mustn't mount anew (a checkbox with its dialog open).
  useLayoutEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    if (!changed || since > 200) return
    for (const el of ref.current?.parentElement?.children ?? []) if (el !== ref.current) el.animate({ opacity: [0, 1] }, { duration: 450, easing: "ease-out" })
  }, [since, changed])
  return <span ref={ref} aria-hidden data-flash="" style={{ animationDelay: `-${since}ms` }} className="pointer-events-none absolute inset-0 animate-cell-flash bg-foreground/7 motion-reduce:hidden dark:bg-foreground/12" />
}

const DataRow = memo(function DataRow<T>({ row, index, line, columns, rowActions, flashOf, measure, selected, navigable, tabbable, selectable, handlers }: DataRowProps<T>) {
  const flash = flashOf?.(row)
  return (
    <TableRow
      ref={measure}
      data-index={line}
      data-state={selected ? "selected" : undefined}
      data-row-index={navigable ? index : undefined}
      tabIndex={navigable ? (tabbable ? 0 : -1) : undefined}
      onKeyDown={navigable ? (e) => handlers.keyDown(e, index, row) : undefined}
      onFocus={navigable ? () => handlers.focus(index) : undefined}
      className={cn(
        selectable && "cursor-pointer",
        selected && "bg-primary/5 shadow-[inset_2px_0_0_var(--primary)]",
        navigable && "outline-none focus:bg-accent/60 focus:shadow-[inset_2px_0_0_var(--ring)]",
      )}
      onClick={selectable ? (e) => handlers.click(e, index, row) : undefined}
      aria-selected={selectable ? selected : undefined}
    >
      {columns.map((c) => (
        <TableCell key={c.id} className={cn("max-w-md py-1.5 align-middle", c.align === "right" && "text-right tabular-nums", c.grow && GROW, flash && "relative", c.className)}>
          {flash && <CellFlash key={flash.at} at={flash.at} changed={!flash.columns || flash.columns.has(c.id)} />}
          {c.cell(row)}
        </TableCell>
      ))}
      {rowActions && (
        <TableCell className={cn("w-px py-1 text-right whitespace-nowrap", flash && "relative")}>
          {flash && <CellFlash key={flash.at} at={flash.at} changed={!flash.columns} />}
          <span data-row-actions>{rowActions(row)}</span>
        </TableCell>
      )}
    </TableRow>
  )
}) as <T>(props: DataRowProps<T>) => ReactNode

/**
 * A group's header, across the table: what its rows hold, how many, and a
 * chevron that folds them away. Clicked anywhere, it folds or unfolds.
 */
const GroupRow = memo(function GroupRow({
  line,
  groupKey,
  label,
  count,
  folded,
  colSpan,
  measure,
  onToggle,
}: {
  line: number
  groupKey: string
  label: ReactNode
  count: number
  folded: boolean
  colSpan: number
  measure: (el: Element | null) => void
  onToggle: (key: string) => void
}) {
  return (
    <tr ref={measure} data-index={line} data-group-row="" className="cursor-pointer border-b bg-muted/30 hover:bg-muted/60" onClick={() => onToggle(groupKey)}>
      <td colSpan={colSpan} className="px-2 py-1.5">
        <button
          type="button"
          aria-expanded={!folded}
          onClick={(e) => {
            e.stopPropagation()
            onToggle(groupKey)
          }}
          className="flex max-w-full items-center gap-1.5 rounded-sm text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", !folded && "rotate-90")} />
          <span className="min-w-0 truncate">{label}</span>
          <span className="text-muted-foreground tabular-nums">{count}</span>
        </button>
      </td>
    </tr>
  )
})

/** The room of the rows not rendered, above or below those that are. */
function Spacer({ height, colSpan }: { height: number; colSpan: number }) {
  return (
    <tr aria-hidden style={{ height }}>
      <td colSpan={colSpan} className="p-0" />
    </tr>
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
