import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Outlet, resolvePath, useLocation, useNavigate, useNavigationType } from "react-router"
import { WindowBar } from "@/components/organisms/WindowBar"
import { closeWindow, drawsWindowBar, giveTabs, inDesktopApp, onTabsTold } from "@/lib/desktopWindow"
import { embedded, onWindowKey } from "@/lib/frame"
import { modHeld } from "@/lib/platform"
import { paths } from "@/lib/routing"
import type { Scope } from "@/lib/scope"
import { arrivedTabs, forgetWindow, hasOtherWindows, loadTabs, newTabId, openTabWindow, packTab, saveTabs, tabHistory, tabPlaceAt, tabScope, type NavEntry, type SavedTab } from "@/lib/tabs"
import { TabScope, useScope } from "./scope"

export type { NavEntry }

type NavHistory = {
  canGoBack: boolean
  canGoForward: boolean
  back: () => void
  forward: () => void
  /** Entries behind the current one, nearest first. Ones from before a reload are unknown and left out. */
  backEntries: { entry: NavEntry; delta: number }[]
  /** Entries ahead of the current one, nearest first. */
  forwardEntries: { entry: NavEntry; delta: number }[]
  go: (delta: number) => void
}

/** A tab as the bar draws it; `shows` is the cluster and namespace its screen says. */
export type OpenTab = { id: string; entry: NavEntry; shows?: Partial<Scope> }

/**
 * The desktop app's tabs (`WindowBar`): each a screen with a cluster, a
 * namespace and a history of its own, which back and forward walk. In a
 * browser, whose tabs are its own, there is one and this is null.
 */
export type Tabs = {
  tabs: OpenTab[]
  active: string
  /** Opens `path` (else the home screen) in a new tab after the current one, on the cluster and namespace of the tab `from` (else the current one), and goes there. */
  open: (path?: string, from?: string) => void
  /** Closes a tab; a window's only one closes the window, while the app has others. */
  close: (id: string) => void
  /** Closes every tab but `id`, which comes to the front. */
  closeOthers: (id: string) => void
  /** Whether a tab closed in this window can come back. */
  canReopen: boolean
  /** Brings back the tab closed last, where it was, with its history, and goes there. */
  reopen: () => void
  select: (id: string) => void
  /** Moves a tab to `index` among them. */
  move: (id: string, index: number) => void
  /** Moves a tab, its history with it, to a window of its own: dropped at a point of the screen, else beside this one. */
  tearOff: (id: string, at?: { x: number; y: number }) => void
}

type SetTitle = (key: string, title: string | undefined, icon: string | undefined) => void

const NavHistoryContext = createContext<NavHistory | null>(null)
const TabsContext = createContext<Tabs | null>(null)
const ShownTabContext = createContext<string | undefined>(undefined)
// Separate so pages naming their entry don't re-render on every navigation.
const SetTitleContext = createContext<SetTitle | null>(null)

export function useNavHistory() {
  const ctx = useContext(NavHistoryContext)
  if (!ctx) throw new Error("useNavHistory must be used under <NavHistoryRoot>")
  return ctx
}

/**
 * Goes up, as Esc does. `up` is the screen's ancestors, nearest first (its
 * crumbs that lead somewhere, the other way round). Where the entry just
 * behind is one of them (the screen was opened from there, an object from its
 * Page as from its table), it goes back there, as back does, scrolled where it
 * was; else to the nearest, as a new entry, and so up a level at a time. An
 * ancestor with no query matches that screen whatever query it had (its
 * filters kept too).
 */
export function useGoUp() {
  const nav = useContext(NavHistoryContext)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  return useCallback(
    (up: string[]) => {
      if (!up.length) return
      const prev = nav?.canGoBack ? nav.backEntries[0] : undefined
      if (prev?.delta === -1) {
        const was = new URL(prev.entry.path, "http://x")
        const from = up.some((to) => {
          const want = resolvePath(to, pathname)
          return was.pathname === want.pathname && (!want.search || was.search === want.search)
        })
        if (from) return nav!.back()
      }
      void navigate(up[0])
    },
    [nav, navigate, pathname],
  )
}

/** The desktop app's tabs, or null where the browser has them. */
export const useTabs = () => useContext(TabsContext)

/**
 * The screen in the shell, each tab's its own: two tabs on one Page, on
 * different namespaces, share no search, filters or open details panel.
 */
export function TabOutlet() {
  return <Outlet key={useContext(ShownTabContext)} />
}

/** Names the current history entry (and the document) for the back/forward menus. */
export function useNavTitle(title: string | undefined, icon: string | undefined) {
  const setTitle = useContext(SetTitleContext)
  const { key } = useLocation()
  useEffect(() => {
    setTitle?.(key, title, icon)
    // A box on another page leaves that page its title.
    if (title && !embedded()) document.title = `${title} · Kubernetic`
  }, [setTitle, key, title, icon])
}

/**
 * The browser history index react-router's browser history keeps in `history.state`.
 * Absent under a memory router, which is what Storybook uses.
 */
function browserIndex(): number | undefined {
  if (embedded()) return undefined
  const state = window.history.state as { idx?: unknown; key?: unknown } | null
  return state && typeof state.idx === "number" && typeof state.key === "string" ? state.idx : undefined
}


type Stack = { entries: (NavEntry | null)[]; index: number }
/** In a browser, whose one tab has the window's scope (`ScopeProvider`), `scope` is only what it started at. */
type TabStack = { id: string; stack: Stack; scope: Scope; shows?: Partial<Scope> }
/** Closed tabs, the last closed last, each with where it stood among the tabs. */
type Closed = { tab: TabStack; at: number }
/**
 * `pending` is the tab a navigation of the tabs' own is taking to the front:
 * shown in front at once, as the router gets there a moment later, so the
 * bar never shows the tab it leaves still in front.
 */
type State = { tabs: TabStack[]; active: string; closed?: Closed[]; pending?: string }

/** `MouseEvent.button` of a mouse's side buttons. */
const MOUSE_BACK = 3
const MOUSE_FORWARD = 4

/** How many closed tabs come back, as a browser keeps them: this window's, never remembered. */
const REOPENABLE = 25

/** How long a tab taken to the front waits for the router before the one that stayed is shown in front again. */
const PENDING_MS = 1000

/** `s` without the tabs of `ids`, which go on the stack of closed ones, unless they `moved` to another window. */
function closeTabs(s: State, ids: string[] | undefined, moved?: boolean): State {
  if (!ids?.length) return s
  const gone = s.tabs.flatMap((tab, at) => (ids.includes(tab.id) ? [{ tab, at }] : []))
  if (!gone.length) return s
  if (moved) return { ...s, tabs: s.tabs.filter((t) => !ids.includes(t.id)) }
  return { ...s, tabs: s.tabs.filter((t) => !ids.includes(t.id)), closed: [...(s.closed ?? []), ...gone].slice(-REOPENABLE) }
}

/**
 * Where a navigation of the tabs' own leads (a tab picked, back or forward in
 * one): the tab, the entry of its history, and the tabs it closes (`moved`,
 * to another window: never reopened here). It rides in
 * the location's state, so it applies only once the router is there (a
 * screen with unsaved changes may keep it from going).
 */
const TAB_NAV = "kpTab"
type TabNav = { tab: string; index: number; close?: string[]; moved?: boolean }

function splitState(state: unknown): { nav?: TabNav; rest?: unknown } {
  if (!state || typeof state !== "object" || !(TAB_NAV in state)) return { rest: state ?? undefined }
  const { [TAB_NAV]: nav, ...rest } = state as Record<string, unknown>
  return { nav: nav as TabNav, rest: Object.keys(rest).length ? rest : undefined }
}

/** Where the current location sits in the session history, after a navigation of `type`. */
function advance(s: Stack, entry: NavEntry, type: "PUSH" | "REPLACE" | "POP", tabs: boolean): Stack {
  if (s.entries[s.index]?.key === entry.key) return s
  if (type === "PUSH") {
    const entries = [...s.entries.slice(0, s.index + 1), entry]
    return { entries, index: entries.length - 1 }
  }
  // Tabs walk their own histories: a POP is only the window's first location.
  if (type === "REPLACE" || tabs) {
    const entries = [...s.entries]
    entries[s.index] = { ...entry, title: entries[s.index]?.title, icon: entries[s.index]?.icon }
    return { entries, index: s.index }
  }
  const known = s.entries.findIndex((e) => e?.key === entry.key)
  if (known >= 0) return { entries: s.entries, index: known }
  // A POP to an entry from before this page load (browser only): trust its index.
  const index = browserIndex() ?? Math.max(0, s.index - 1)
  const entries = [...s.entries]
  entries[index] = entry
  return { entries, index }
}

function initialState(tabs: boolean, here: NavEntry, scope: Scope): State {
  if (!tabs) {
    // After a reload the browser still holds the entries before this one.
    const start = browserIndex() ?? 0
    return { tabs: [{ id: "main", scope, stack: { entries: [...Array<null>(start).fill(null), here], index: start } }], active: "main" }
  }
  const saved = loadTabs()
  const restored = (saved?.tabs ?? []).map<TabStack>((t) => ({ id: t.id, scope: tabScope(t) ?? scope, shows: t.shows, stack: tabHistory(t) }))
  // The window opens on the tab in front (`restoreTabLocation`), keeping its name until the screen names itself.
  const front = restored.find((t) => t.id === saved?.active)
  if (!front) return { tabs: [...restored, { id: newTabId(), scope, stack: { entries: [here], index: 0 } }], active: "" }
  const { entries, index } = front.stack
  const was = entries[index]
  front.stack = { entries: entries.with(index, { ...here, ...(was?.path === here.path && { title: was.title, icon: was.icon }) }), index }
  return { tabs: restored, active: front.id }
}

/** `s` with the entry of `key` named, or undefined where no tab has it (yet). */
function nameEntry(s: State, key: string, title: string | undefined, icon: string | undefined): State | undefined {
  for (const [ti, t] of s.tabs.entries()) {
    const i = t.stack.entries.findIndex((e) => e?.key === key)
    const e = t.stack.entries[i]
    if (!e) continue
    if (e.title === title && e.icon === icon) return s
    const entries = [...t.stack.entries]
    entries[i] = { ...e, title, icon }
    const tabs = [...s.tabs]
    tabs[ti] = { ...t, stack: { ...t.stack, entries } }
    return { ...s, tabs }
  }
  return undefined
}

/** `s` with a tab changed, or `s` itself where it is as it was. */
function patchTab(s: State, id: string, patch: Partial<TabStack>): State {
  return s.tabs.some((t) => t.id === id) ? { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) } : s
}

/**
 * The tab a location belongs to: the one a navigation of the tabs' own leads
 * to, before `active` says so (that follows in an effect), else the active one.
 * So a tab's screen never renders, nor lists, on another's cluster and namespace.
 */
function tabOf(s: State, locationState: unknown): TabStack {
  const { nav } = splitState(locationState)
  const led = nav && s.tabs.find((t) => t.id === nav.tab && t.stack.entries[nav.index] !== undefined)
  return led ?? s.tabs.find((t) => t.id === s.active) ?? s.tabs[0]
}

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.closest("input, textarea, select, [contenteditable], .cm-editor") !== null)

/** A link to a screen of the portal's own, as the path to open in a tab. */
function ownLink(target: EventTarget | null): string | undefined {
  const a = target instanceof Element ? target.closest("a[href]") : null
  if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return undefined
  const url = new URL(a.href, window.location.href)
  return url.origin === window.location.origin ? url.pathname + url.search + url.hash : undefined
}

/**
 * Root route: tracks the session history so back/forward can show where they
 * lead, and binds ⌘[ / ⌘] (and ⌘← / ⌘→) on every screen, and in the desktop
 * app the mouse's back and forward buttons. Works under both the memory router
 * (Storybook) and the browser router. In the desktop app it also draws the
 * window's top (`WindowBar`) and keeps its tabs, each with a history of its own.
 */
export function NavHistoryRoot() {
  const location = useLocation()
  const type = useNavigationType()
  const navigate = useNavigate()
  const path = location.pathname + location.search
  const [withTabs] = useState(drawsWindowBar)
  // The page makes room for the bar (index.css) before it is first painted.
  useLayoutEffect(() => {
    if (!withTabs) return
    document.documentElement.toggleAttribute("data-window-bar", true)
    return () => void document.documentElement.toggleAttribute("data-window-bar", false)
  }, [withTabs])
  const { scope: lastScope } = useScope()
  const [state, setState] = useState<State>(() => {
    const s = initialState(withTabs, { key: location.key, path, state: splitState(location.state).rest }, lastScope)
    return s.active ? s : { ...s, active: s.tabs.at(-1)!.id }
  })

  // Names given before their entry is there: a screen names itself in an effect, which runs before this root's.
  const early = useRef(new Map<string, { title?: string; icon?: string }>())

  useEffect(() => {
    const { nav, rest } = splitState(location.state)
    const entry: NavEntry = { key: location.key, path, state: rest }
    const move = (s: State): State => {
      const target = nav && s.tabs.find((t) => t.id === nav.tab)
      if (nav && target?.stack.entries[nav.index] !== undefined) {
        const was = target.stack.entries[nav.index]
        if (was?.key === entry.key && s.active === target.id) return s
        const entries = [...target.stack.entries]
        entries[nav.index] = { ...entry, title: was?.title, icon: was?.icon }
        // A tab coming back leaves the closed ones.
        const closed = s.closed?.filter((c) => c.tab.id !== target.id)
        const tabs = s.tabs.map((t) => (t === target ? { ...t, stack: { entries, index: nav.index } } : t))
        return closeTabs({ tabs, active: target.id, closed }, nav.close, nav.moved)
      }
      const i = s.tabs.findIndex((t) => t.id === s.active)
      const stack = advance(s.tabs[i].stack, entry, type, withTabs)
      if (stack === s.tabs[i].stack) return s
      const tabs = [...s.tabs]
      tabs[i] = { ...tabs[i], stack }
      return { ...s, tabs }
    }
    setState((s) => {
      const next = s.pending ? { ...move(s), pending: undefined } : move(s)
      const name = early.current.get(entry.key)
      return (name && nameEntry(next, entry.key, name.title, name.icon)) || next
    })
  }, [location.key, location.state, path, type, withTabs])

  useEffect(() => {
    if (!withTabs) return
    saveTabs({
      tabs: state.tabs.flatMap((t) => {
        const e = t.stack.entries[t.stack.index]
        return e ? [{ id: t.id, path: e.path, title: e.title, icon: e.icon, scope: t.scope, shows: t.shows }] : []
      }),
      active: state.active,
    })
  }, [state, withTabs])

  // The tab on screen, and the cluster and namespace picked in it.
  const shown = tabOf(state, location.state)
  const onPick = useCallback((scope: Scope) => setState((s) => patchTab(s, shown.id, { scope })), [shown.id])
  // Kept with the tab, for the bar to tell two of one title apart.
  const onShown = useCallback(
    (shows: Partial<Scope>) =>
      setState((s) => {
        const was = s.tabs.find((t) => t.id === shown.id)?.shows
        return was && was.cluster === shows.cluster && was.namespace === shows.namespace ? s : patchTab(s, shown.id, { shows })
      }),
    [shown.id],
  )

  const setTitle = useCallback<SetTitle>(
    (key, title, icon) =>
      setState((s) => {
        const named = nameEntry(s, key, title, icon)
        if (!named) {
          early.current.set(key, { title, icon })
          // Kept for the few entries about to arrive; never read again once they have.
          if (early.current.size > 50) early.current.delete(early.current.keys().next().value!)
        }
        return named ?? s
      }),
    [],
  )

  // To a tab, at `index` of its history: in front at once, the router following. A screen with unsaved changes
  // may keep it from going: then the tab that stayed is back in front.
  const toTab = useCallback(
    (tab: string, path: string, nav: TabNav, extra: object = {}) => {
      setState((s) => (s.pending === tab ? s : { ...s, pending: tab }))
      void Promise.resolve(navigate(path, { replace: true, state: { ...extra, [TAB_NAV]: nav } })).then(() =>
        window.setTimeout(() => setState((s) => (s.pending === tab ? { ...s, pending: undefined } : s)), PENDING_MS),
      )
    },
    [navigate],
  )

  // Into a tab's history, at `index`: where back, forward and a tab picked go in the desktop app.
  const visit = useCallback(
    (tab: TabStack, index: number, close?: string[], moved?: boolean) => {
      const entry = tab.stack.entries[index]
      if (!entry) return
      const extra = entry.state && typeof entry.state === "object" ? entry.state : {}
      toTab(tab.id, entry.path, { tab: tab.id, index, close, moved }, extra)
    },
    [toTab],
  )

  // Tabs on their way to another window. They are handed over once they are gone from here: a screen with unsaved
  // changes asks first, and may keep its tab. Then nothing is handed over, until they are asked to leave again.
  const leaving = useRef<{ ids: string[]; then: () => void } | null>(null)
  useEffect(() => {
    const l = leaving.current
    if (!l || state.tabs.some((t) => l.ids.includes(t.id))) return
    leaving.current = null
    l.then()
  }, [state.tabs])
  const leave = useCallback(
    (ids: string[], then: (tabs: SavedTab[], all: boolean) => void) => {
      const gone = state.tabs.filter((t) => ids.includes(t.id))
      if (!gone.length) return
      const stays = state.tabs.filter((t) => !ids.includes(t.id))
      leaving.current = { ids, then: () => then(gone.flatMap((t) => packTab(t) ?? []), !stays.length) }
      if (!ids.includes(state.active)) return setState((s) => closeTabs(s, ids, true))
      // The nearest tab that stays comes to the front, one after it first; with none, the home screen, while the window closes.
      const i = state.tabs.findIndex((t) => t.id === state.active)
      const next = state.tabs.slice(i).find((t) => stays.includes(t)) ?? state.tabs.slice(0, i).findLast((t) => stays.includes(t))
      if (next) return visit(next, next.stack.index, ids, true)
      const home: TabStack = { id: newTabId(), scope: state.tabs[i].scope, stack: { entries: [{ key: "", path: paths.page("home") }], index: 0 } }
      setState((s) => ({ ...s, tabs: [...s.tabs, home] }))
      visit(home, 0, ids, true)
    },
    [state.tabs, state.active, visit],
  )

  const active = state.tabs.find((t) => t.id === state.active) ?? state.tabs[0]
  const stack = active.stack

  const value = useMemo<NavHistory>(() => {
    const around = (from: number, to: number, step: number) => {
      const out: { entry: NavEntry; delta: number }[] = []
      for (let i = from; i !== to; i += step) {
        const entry = stack.entries[i]
        if (entry) out.push({ entry, delta: i - stack.index })
      }
      return out
    }
    const go = (delta: number) => (withTabs ? visit(active, stack.index + delta) : navigate(delta))
    return {
      canGoBack: stack.index > 0 && (!withTabs || !!stack.entries[stack.index - 1]),
      canGoForward: stack.index < stack.entries.length - 1,
      back: () => go(-1),
      forward: () => go(1),
      backEntries: around(stack.index - 1, -1, -1),
      forwardEntries: around(stack.index + 1, stack.entries.length, 1),
      go,
    }
  }, [active, stack, navigate, visit, withTabs])

  const tabs = useMemo<Tabs | null>(() => {
    if (!withTabs) return null
    const select = (id: string) => {
      const t = state.tabs.find((t) => t.id === id)
      if (t && id !== state.active) visit(t, t.stack.index)
    }
    return {
      tabs: state.tabs.flatMap((t) => {
        const entry = t.stack.entries[t.stack.index]
        return entry ? [{ id: t.id, entry, shows: t.shows }] : []
      }),
      active: state.pending ?? state.active,
      // The home screen itself, not `/`, which would show nothing before it leads there.
      open: (to = paths.page("home"), from = state.active) => {
        const scope = (state.tabs.find((t) => t.id === from) ?? state.tabs[0]).scope
        const tab: TabStack = { id: newTabId(), scope, stack: { entries: [{ key: "", path: to }], index: 0 } }
        setState((s) => {
          const tabs = [...s.tabs]
          tabs.splice(tabs.findIndex((t) => t.id === s.active) + 1, 0, tab)
          return { ...s, tabs }
        })
        toTab(tab.id, to, { tab: tab.id, index: 0 })
      },
      close: (id) => {
        leaving.current = null
        if (state.tabs.length < 2) return hasOtherWindows() ? closeWindow() : undefined
        if (id !== state.active) return setState((s) => closeTabs(s, [id]))
        // The tab after it comes to the front, else the one before; it goes once that is on screen.
        const i = state.tabs.findIndex((t) => t.id === id)
        const next = state.tabs[i + 1] ?? state.tabs[i - 1]
        visit(next, next.stack.index, [id])
      },
      closeOthers: (id) => {
        const keep = state.tabs.find((t) => t.id === id)
        if (!keep) return
        leaving.current = null
        const others = state.tabs.flatMap((t) => (t.id === id ? [] : [t.id]))
        if (id === state.active) setState((s) => closeTabs(s, others))
        else visit(keep, keep.stack.index, others)
      },
      canReopen: !!state.closed?.length,
      reopen: () => {
        const last = state.closed?.at(-1)
        if (!last) return
        // Back where it stood, its history whole; it leaves the closed ones once it is on screen.
        setState((s) => {
          if (s.tabs.some((t) => t.id === last.tab.id)) return s
          const tabs = [...s.tabs]
          tabs.splice(Math.min(last.at, tabs.length), 0, last.tab)
          return { ...s, tabs }
        })
        visit(last.tab, last.tab.stack.index)
      },
      select,
      move: (id, index) =>
        setState((s) => {
          const from = s.tabs.findIndex((t) => t.id === id)
          if (from < 0 || from === index) return s
          const tabs = [...s.tabs]
          const [t] = tabs.splice(from, 1)
          tabs.splice(index, 0, t)
          return { ...s, tabs }
        }),
      tearOff: (id, at) => {
        if (state.tabs.length > 1) leave([id], ([tab]) => tab && openTabWindow(tab, at))
      },
    }
  }, [withTabs, state, visit, toTab, leave])

  // What the app says of tabs moving between its windows (desktop_tabs.go).
  const told = useRef<Parameters<typeof onTabsTold>[0]>(() => {})
  told.current = (e) => {
    if (e.type === "closed") return forgetWindow(e.window)
    if (e.type === "leave") return leave(state.tabs.map((t) => t.id), (tabs, all) => giveTabs(e.to, tabs, all))
    if (e.type === "dropped") {
      const { tab, to, x, y } = e
      if (to) return leave([tab], (tabs, all) => giveTabs(to, tabs, all, x))
      return tabs?.tearOff(tab, y === undefined ? undefined : { x, y })
    }
    if (e.type !== "join") return
    const came = arrivedTabs(e.tabs).map<TabStack>((t) => ({ id: t.id, scope: tabScope(t) ?? shown.scope, shows: t.shows, stack: tabHistory(t) }))
    if (!came.length) return
    const at = e.x === undefined ? undefined : tabPlaceAt(e.x).index
    setState((s) => ({ ...s, tabs: s.tabs.toSpliced(at ?? s.tabs.length, 0, ...came) }))
    // One dropped here comes to the front; windows merged into this one leave it on its screen.
    if (at !== undefined) visit(came[0], came[0].stack.index)
  }
  useEffect(() => (withTabs ? onTabsTold((e) => told.current(e)) : undefined), [withTabs])

  const latest = useRef({ nav: value, tabs })
  latest.current = { nav: value, tabs }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const back = e.key === "[" || e.key === "ArrowLeft"
      if (!back && e.key !== "]" && e.key !== "ArrowRight") return
      // Editors use ⌘[ / ⌘] to change indentation, and fields ⌘← / ⌘→ to move the caret.
      if (isEditable(e.target)) return
      // Keep the browser from leaving the app (or, in Storybook, the story).
      e.preventDefault()
      const nav = latest.current.nav
      if (back && nav.canGoBack) nav.back()
      if (!back && nav.canGoForward) nav.forward()
    }
    return onWindowKey(onKey)
  }, [])

  // The mouse's own back and forward buttons, in a field too, as in a browser. Only the desktop app's: a browser
  // goes back and forward by itself, and would do it twice.
  useEffect(() => {
    if (!inDesktopApp()) return
    const onButton = (e: MouseEvent) => {
      if (e.button !== MOUSE_BACK && e.button !== MOUSE_FORWARD) return
      // The whole press: WebView2 would walk the window's history, which isn't the tab's.
      e.preventDefault()
      if (e.type !== "mouseup") return
      const nav = latest.current.nav
      if (e.button === MOUSE_BACK && nav.canGoBack) nav.back()
      if (e.button === MOUSE_FORWARD && nav.canGoForward) nav.forward()
    }
    const events = ["mousedown", "mouseup", "auxclick"] as const
    // Capture: whatever is under the pointer.
    for (const type of events) window.addEventListener(type, onButton, true)
    return () => {
      for (const type of events) window.removeEventListener(type, onButton, true)
    }
  }, [])

  // The tabs' keys, as a browser's: ⌘T, ⌘W, ⇧⌘T, ⌘1–⌘8 and ⌘9 for the last, ⌃Tab and ⇧⌘[ / ⇧⌘] to the next and previous
  // (Ctrl for ⌘ on Windows). A link ⌘-clicked or middle-clicked opens in a new tab.
  useEffect(() => {
    if (!withTabs) return
    const step = (by: number) => {
      const t = latest.current.tabs
      if (!t) return
      const i = t.tabs.findIndex((x) => x.id === t.active)
      t.select(t.tabs[(i + by + t.tabs.length) % t.tabs.length].id)
    }
    const onKey = (e: KeyboardEvent) => {
      const t = latest.current.tabs
      if (!t || e.altKey) return
      if (e.ctrlKey && !e.metaKey && e.key === "Tab") return e.preventDefault(), step(e.shiftKey ? -1 : 1)
      // ⌘ on a Mac, Ctrl elsewhere (the Windows app).
      if (!modHeld(e)) return
      if (e.shiftKey && e.key.toLowerCase() === "t") return e.preventDefault(), t.reopen()
      if (e.shiftKey && (e.key === "[" || e.key === "{" || e.key === "]" || e.key === "}")) return e.preventDefault(), step(e.key === "[" || e.key === "{" ? -1 : 1)
      if (e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === "t") return e.preventDefault(), t.open()
      if (key === "w") return e.preventDefault(), t.close(t.active)
      if (/^[1-9]$/.test(e.key)) {
        e.preventDefault()
        const n = Number(e.key)
        const to = n === 9 ? t.tabs.at(-1) : t.tabs[n - 1]
        if (to) t.select(to.id)
      }
    }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || !(e.button === 1 || (e.button === 0 && modHeld(e)))) return
      const to = ownLink(e.target)
      if (!to) return
      e.preventDefault()
      latest.current.tabs?.open(to)
    }
    const off = onWindowKey(onKey)
    // Capture: before the router's own link handler, which would follow it here.
    document.addEventListener("click", onClick, true)
    document.addEventListener("auxclick", onClick, true)
    return () => {
      off()
      document.removeEventListener("click", onClick, true)
      document.removeEventListener("auxclick", onClick, true)
    }
  }, [withTabs])

  return (
    <SetTitleContext.Provider value={setTitle}>
      <NavHistoryContext.Provider value={value}>
        <TabsContext.Provider value={tabs}>
          {withTabs && <WindowBar />}
          <ShownTabContext.Provider value={shown.id}>
            {withTabs ? (
              <TabScope scope={shown.scope} onPick={onPick} onShown={onShown}>
                <Outlet />
              </TabScope>
            ) : (
              <Outlet />
            )}
          </ShownTabContext.Provider>
        </TabsContext.Provider>
      </NavHistoryContext.Provider>
    </SetTitleContext.Provider>
  )
}
