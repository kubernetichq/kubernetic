import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react"
import { onWindowKey } from "@/lib/frame"
import { isBound } from "@/lib/useKeyShortcut"

/** Marks a table that takes part in keyboard navigation. */
export const TABLE_SELECTOR = "[data-keyboard-table]"

/** Every table on the page, in document order — including ones still loading. */
const tables = () => Array.from(document.querySelectorAll<HTMLElement>(TABLE_SELECTOR))

/** The row a table's roving tabindex sits on, else its first row. */
const activeRow = (table: HTMLElement | undefined) =>
  table?.querySelector<HTMLElement>('[data-row-index][tabindex="0"]') ?? table?.querySelector<HTMLElement>("[data-row-index]")

/** Tables that have rows to focus right now. */
export const focusableTables = () => tables().filter((t) => activeRow(t))

/**
 * Puts the focus back on the row a control belongs to — for a menu that would
 * otherwise hand it back to the trigger inside the cell.
 */
export function focusOwningRow(el: Element | null | undefined) {
  const row = el?.closest<HTMLElement>("[data-row-index]")
  row?.focus()
  return !!row
}

/**
 * Hands the keyboard back to the selected row — for a panel closing from a
 * control of its own. Call it before clearing the selection, while the row is
 * still marked. Other tables on the page may hold a selection of their own
 * (`rowClick: select`), so the table showing its row in the panel goes first.
 */
export function selectedRow() {
  const selected = '[data-row-index][data-state="selected"]'
  return document.querySelector<HTMLElement>(`[data-details-open] ${selected}`) ?? document.querySelector<HTMLElement>(selected)
}

export function focusSelectedRow() {
  const row = selectedRow()
  row?.focus()
  return !!row
}

export function focusTable(table: HTMLElement | undefined, { preventScroll = false } = {}) {
  const row = activeRow(table)
  row?.focus({ preventScroll })
  return !!row
}

const editing = (el: Element | null) => !!el?.closest("input,textarea,select,[contenteditable='true']")
/** A dialog or menu owns the keyboard while it is open. */
const layered = (el: Element | null) => !!el?.closest("[role='dialog'],[role='alertdialog'],[role='menu']")

/** T steps to the next table on the page (⇧T the previous), from anywhere, unless something on screen binds T (an object's Terminal). */
function onKeyDown(e: KeyboardEvent) {
  if ((e.key !== "t" && e.key !== "T") || e.metaKey || e.ctrlKey || e.altKey || isBound(e)) return
  const active = document.activeElement
  if (editing(active) || layered(active)) return
  const all = focusableTables()
  if (!all.length) return
  const here = active instanceof Element ? active.closest<HTMLElement>(TABLE_SELECTOR) : null
  const from = here ? all.indexOf(here) : -1
  const step = e.key === "T" ? -1 : 1
  // Outside any table, T goes to the first one.
  const next = from < 0 ? all[0] : all[(from + step + all.length) % all.length]
  if (focusTable(next)) e.preventDefault()
}

// The tables currently on the page, and who wants to hear about it. One
// keydown listener serves them all.
const ring = new Set<object>()
let unlisten: (() => void) | undefined
const listeners = new Set<() => void>()
const announce = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/**
 * Joins this table to the page's ring while it has rows to show, and reports
 * how many tables are in it — a table that loads later is counted as it
 * arrives, so the hint for T appears with it.
 */
export function useTableRing(joined: boolean) {
  const token = useRef({})
  useEffect(() => {
    if (!joined) return
    if (ring.size === 0) unlisten = onWindowKey(onKeyDown)
    ring.add(token.current)
    announce()
    const self = token.current
    return () => {
      ring.delete(self)
      announce()
      if (ring.size === 0) unlisten?.()
    }
  }, [joined])
  return useSyncExternalStore(subscribe, () => ring.size)
}

/** Marks a table's root, whatever it holds: where "/" looks for its search box. */
export const TABLE_ROOT = "data-table"
/** The key that focuses a table's search box. */
export const SEARCH_KEY = "/"

const searchBox = (table: Element | null | undefined) => table?.querySelector<HTMLInputElement>('[data-slot="search-input"] input') ?? undefined

/** The table whose search box "/" focuses: the one the focus is in, else the one under the pointer, else the first on the page that has one. */
function searchTarget(): Element | undefined {
  const roots = Array.from(document.querySelectorAll(`[${TABLE_ROOT}]`)).filter((t) => searchBox(t))
  const active = document.activeElement
  const here = active instanceof Element ? active.closest(`[${TABLE_ROOT}]`) : null
  if (here && roots.includes(here)) return here
  return roots.filter((t) => t.matches(":hover")).at(-1) ?? roots[0]
}

/**
 * "/" focuses the search box of `searchTarget`, from anywhere but a field, a
 * dialog or a menu, unless something on screen binds it.
 */
function onSearchKey(e: KeyboardEvent) {
  if (e.key !== SEARCH_KEY || e.metaKey || e.ctrlKey || e.altKey || e.repeat || isBound(e)) return
  const active = document.activeElement
  if (editing(active) || layered(active)) return
  const box = searchBox(searchTarget())
  if (!box) return
  e.preventDefault()
  box.focus()
  box.select()
}

// Which table "/" goes to, kept as the focus and the pointer move (once a
// frame), so only its box shows the key. One set of listeners serves them all.
let target: Element | undefined
const targetListeners = new Set<() => void>()
let frame = 0
const retarget = () => {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    const next = searchTarget()
    if (next === target) return
    target = next
    targetListeners.forEach((l) => l())
  })
}
const subscribeTarget = (l: () => void) => {
  targetListeners.add(l)
  return () => targetListeners.delete(l)
}

let searchTables = 0
let unlistenSearch: (() => void) | undefined

function listenSearch() {
  const unkey = onWindowKey(onSearchKey)
  const events = ["focusin", "focusout", "pointerover"] as const
  events.forEach((t) => document.addEventListener(t, retarget))
  return () => {
    unkey()
    events.forEach((t) => document.removeEventListener(t, retarget))
    cancelAnimationFrame(frame)
    frame = 0
    target = undefined
  }
}

/**
 * Listens for "/" while this table has a search box, and says whether it is
 * the table "/" goes to now, whose box shows the key.
 */
export function useSearchKey(enabled: boolean, root: RefObject<Element | null>) {
  useEffect(() => {
    if (!enabled) return
    if (searchTables++ === 0) unlistenSearch = listenSearch()
    retarget()
    return () => {
      if (--searchTables === 0) unlistenSearch?.()
      else retarget()
    }
  }, [enabled])
  const isTarget = useSyncExternalStore(subscribeTarget, () => !!root.current && target === root.current)
  return enabled && isTarget
}
