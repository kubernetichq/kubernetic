import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { Outlet, useLocation, useNavigate, useNavigationType } from "react-router"
import { embedded, onWindowKey } from "@/lib/frame"

/** A session history entry this page load has seen. */
export type NavEntry = { key: string; path: string; title?: string; icon?: string }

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

type SetTitle = (key: string, title: string | undefined, icon: string | undefined) => void

const NavHistoryContext = createContext<NavHistory | null>(null)
// Separate so pages naming their entry don't re-render on every navigation.
const SetTitleContext = createContext<SetTitle | null>(null)

export function useNavHistory() {
  const ctx = useContext(NavHistoryContext)
  if (!ctx) throw new Error("useNavHistory must be used under <NavHistoryRoot>")
  return ctx
}

/** Names the current history entry (and the document) for the back/forward menus. */
export function useNavTitle(title: string | undefined, icon: string | undefined) {
  const setTitle = useContext(SetTitleContext)
  const { key } = useLocation()
  useEffect(() => {
    setTitle?.(key, title, icon)
    // A box on another page leaves that page its title.
    if (title && !embedded()) document.title = `${title} · Kubernetic Portal`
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

/** Where the current location sits in the session history, after a navigation of `type`. */
function advance(s: Stack, entry: NavEntry, type: "PUSH" | "REPLACE" | "POP"): Stack {
  if (s.entries[s.index]?.key === entry.key) return s
  if (type === "PUSH") {
    const entries = [...s.entries.slice(0, s.index + 1), entry]
    return { entries, index: entries.length - 1 }
  }
  if (type === "REPLACE") {
    const entries = [...s.entries]
    entries[s.index] = entry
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

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.closest("input, textarea, select, [contenteditable], .cm-editor") !== null)

/**
 * Root route: tracks the session history so back/forward can show where they
 * lead, and binds ⌘[ / ⌘] (and ⌘← / ⌘→) on every screen. Works under both the memory router
 * (Storybook) and the browser router.
 */
export function NavHistoryRoot() {
  const location = useLocation()
  const type = useNavigationType()
  const navigate = useNavigate()
  const path = location.pathname + location.search
  const [stack, setStack] = useState<Stack>(() => {
    // After a reload the browser still holds the entries before this one.
    const start = browserIndex() ?? 0
    return { entries: [...Array<null>(start).fill(null), { key: location.key, path }], index: start }
  })

  useEffect(() => {
    setStack((s) => advance(s, { key: location.key, path }, type))
  }, [location.key, path, type])

  const setTitle = useCallback<SetTitle>(
    (key, title, icon) =>
      setStack((s) => {
        const i = s.entries.findIndex((e) => e?.key === key)
        const e = s.entries[i]
        if (!e || (e.title === title && e.icon === icon)) return s
        const entries = [...s.entries]
        entries[i] = { ...e, title, icon }
        return { ...s, entries }
      }),
    [],
  )

  const value = useMemo<NavHistory>(() => {
    const around = (from: number, to: number, step: number) => {
      const out: { entry: NavEntry; delta: number }[] = []
      for (let i = from; i !== to; i += step) {
        const entry = stack.entries[i]
        if (entry) out.push({ entry, delta: i - stack.index })
      }
      return out
    }
    return {
      canGoBack: stack.index > 0,
      canGoForward: stack.index < stack.entries.length - 1,
      back: () => navigate(-1),
      forward: () => navigate(1),
      backEntries: around(stack.index - 1, -1, -1),
      forwardEntries: around(stack.index + 1, stack.entries.length, 1),
      go: (delta) => navigate(delta),
    }
  }, [stack, navigate])

  const latest = useRef(value)
  latest.current = value
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const back = e.key === "[" || e.key === "ArrowLeft"
      if (!back && e.key !== "]" && e.key !== "ArrowRight") return
      // Editors use ⌘[ / ⌘] to change indentation, and fields ⌘← / ⌘→ to move the caret.
      if (isEditable(e.target)) return
      // Keep the browser from leaving the app (or, in Storybook, the story).
      e.preventDefault()
      const nav = latest.current
      if (back && nav.canGoBack) nav.back()
      if (!back && nav.canGoForward) nav.forward()
    }
    return onWindowKey(onKey)
  }, [])

  return (
    <SetTitleContext.Provider value={setTitle}>
      <NavHistoryContext.Provider value={value}>
        <Outlet />
      </NavHistoryContext.Provider>
    </SetTitleContext.Provider>
  )
}
