import { openAppWindow, pageColor } from "./desktopWindow"
import { isScope, type Scope } from "./scope"

/**
 * The desktop app's tabs, remembered per browser and window (`idp.tabs`, a
 * window torn off adding its name): each one's screen, title, icon, cluster and
 * namespace, and which is in front. Their histories aren't, but for a tab moving to another
 * window, which takes its own along: a tab reopens on its screen alone. The
 * app starts with one window, which has the tabs of all those open when it quit.
 */

const STORAGE_KEY = "idp.tabs"
/** Which window this is, for a reload: sessionStorage is the window's own. */
const WINDOW_KEY = "idp.window"
/** The app's first window: `mainWindow` in desktop.go. */
const MAIN = "main"
/** How many entries of a tab's history, before and after where it is, go with it to another window. */
const HISTORY = 50

/** A session history entry this page load has seen, and the navigation state it was reached with. */
export type NavEntry = { key: string; path: string; title?: string; icon?: string; state?: unknown }
export type TabHistory = { entries: (NavEntry | null)[]; index: number }

/** `scope` is missing from tabs saved before each had its own; `shows` is the cluster and namespace its screen says (`TabScope`'s `onShown`). */
export type SavedTab = { id: string; path: string; title?: string; icon?: string; scope?: Scope; shows?: Partial<Scope>; history?: TabHistory }
/** `from` is the window a new one's tab was torn off, which has what it showed. */
export type SavedTabs = { tabs: SavedTab[]; active: string; from?: string }

let current = MAIN

const storageKey = (name: string) => (name === MAIN ? STORAGE_KEY : `${STORAGE_KEY}.${name}`)

const isPath = (p: unknown) => typeof p === "string" && p.startsWith("/")

const isTab = (t: unknown): t is SavedTab => {
  const v = t as SavedTab | null
  return !!v && typeof v.id === "string" && isPath(v.path)
}

const isHistory = (h: TabHistory | undefined): h is TabHistory =>
  !!h && Array.isArray(h.entries) && h.entries.every((e) => e === null || (typeof e?.key === "string" && isPath(e.path))) && !!h.entries[h.index]

function load(name: string): SavedTabs | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey(name)) ?? "null") as SavedTabs | null
    if (!v || !Array.isArray(v.tabs) || typeof v.active !== "string") return undefined
    const tabs = v.tabs.filter(isTab)
    return tabs.length ? { tabs, active: v.active, from: typeof v.from === "string" ? v.from : undefined } : undefined
  } catch {
    return undefined
  }
}

function save(name: string, tabs: SavedTabs) {
  try {
    localStorage.setItem(storageKey(name), JSON.stringify(tabs))
  } catch {
    // Not remembered: the next launch opens one tab.
  }
}

export const loadTabs = () => load(current)
export const saveTabs = (tabs: SavedTabs) => save(current, tabs)

/** Forgets a window's tabs: it was closed while others stay, or gave them away. */
export function forgetWindow(name: string) {
  try {
    localStorage.removeItem(storageKey(name))
  } catch {
    // Storage refused: nothing was remembered.
  }
}

/** The other windows, by what is remembered of each. */
function otherWindows(): string[] {
  try {
    return Object.keys(localStorage)
      .flatMap((k) => (k === STORAGE_KEY ? [MAIN] : k.startsWith(`${STORAGE_KEY}.`) ? [k.slice(STORAGE_KEY.length + 1)] : []))
      .filter((name) => name !== current)
      .sort()
  } catch {
    return []
  }
}

export const otherWindowCount = () => otherWindows().length
export const hasOtherWindows = () => otherWindowCount() > 0

/** This window's name, as the app knows it. */
export const windowName = () => current

/** The window this new one's tab was torn off, asked before the page has learnt which window it is; none for any other start, a reload too. */
export function tornOffFrom(): string | undefined {
  const asked = new URLSearchParams(window.location.search).get("window")
  return asked ? load(asked)?.from : undefined
}

/** Whether this is the app's first window (or a browser's): what is told once per start is told there. */
export const isMainWindow = () => current === MAIN

export const newTabId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

/** The cluster and namespace a saved tab was on, if it says. */
export const tabScope = (t: SavedTab): Scope | undefined => (isScope(t.scope) ? t.scope : undefined)

/** A tab as another window takes it, history, cluster and namespace and all. */
export function packTab({ id, scope, shows, stack: { entries, index } }: { id: string; scope: Scope; shows?: Partial<Scope>; stack: TabHistory }): SavedTab | undefined {
  const here = entries[index]
  if (!here) return undefined
  const from = Math.max(0, index - HISTORY)
  return { id, path: here.path, title: here.title, icon: here.icon, scope, shows, history: { entries: entries.slice(from, index + HISTORY + 1), index: index - from } }
}

/** The history a saved tab opens with: its own where it came with one, else its screen alone. */
export function tabHistory(t: SavedTab): TabHistory {
  return isHistory(t.history) ? t.history : { entries: [{ key: `saved:${t.id}`, path: t.path, title: t.title, icon: t.icon }], index: 0 }
}

/** The tabs of a message from another window, under names of their own here. */
export const arrivedTabs = (tabs: unknown): SavedTab[] => (Array.isArray(tabs) ? tabs.filter(isTab).map((t) => ({ ...t, id: newTabId() })) : [])

/** Opens a window of the app with a tab, its top where it was dropped (`at`), else beside this one. */
export function openTabWindow(tab: SavedTab, at?: { x: number; y: number }) {
  const name = newTabId()
  save(name, { tabs: [tab], active: tab.id, from: current })
  openAppWindow(name, pageColor(), at)
}

/** Where a tab dropped at `x` of the window's top goes: its place among the tabs, and the edge it goes in at. */
export function tabPlaceAt(x: number): { index: number; edge: number } {
  const pills = [...document.querySelectorAll("[data-window-tab]")].map((el) => el.getBoundingClientRect())
  const before = pills.findIndex((r) => x < r.left + r.width / 2)
  const index = before < 0 ? pills.length : before
  return { index, edge: pills[index]?.left ?? pills.at(-1)?.right ?? 0 }
}

/**
 * Learns which window this is: its link names it (`?window=`, `windowParam`
 * in desktop_tabs.go) unless it is the first, which on the app's start takes
 * in the tabs of the others there were. A reload is the same window.
 */
function claimWindow() {
  let kept: string | null = null
  const asked = new URLSearchParams(window.location.search).get("window")
  try {
    kept = sessionStorage.getItem(WINDOW_KEY)
    sessionStorage.setItem(WINDOW_KEY, asked ?? kept ?? MAIN)
  } catch {
    // Not kept: a reload can't be told from a start, which would take the tabs of windows still open.
    kept = MAIN
  }
  current = asked ?? kept ?? MAIN
  if (asked) window.history.replaceState(null, "", window.location.pathname)
  if (asked || kept) return
  gatherWindows()
}

/** Takes in the tabs of every window there was when the app quit, after this one's, whose front tab stays in front. */
function gatherWindows() {
  const others = otherWindows()
  if (!others.length) return
  const all = [MAIN, ...others].flatMap((name) => load(name) ?? [])
  if (all.length) saveTabs({ tabs: all.flatMap((w) => w.tabs), active: all[0].active })
  others.forEach(forgetWindow)
}

/**
 * The window opens on the home screen (its link is `/`): there, before the
 * router reads the address, the tab in front when the app last ran takes its
 * place. A reload keeps the screen it was on.
 */
export function restoreTabLocation() {
  claimWindow()
  if (window.location.pathname !== "/" || window.location.search) return
  const saved = loadTabs()
  const tab = saved?.tabs.find((t) => t.id === saved.active)
  if (tab && tab.path !== "/") window.history.replaceState(null, "", tab.path)
}
