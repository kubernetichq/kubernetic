import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react"
import { Outlet, useLocation, useNavigate, useNavigationType } from "react-router"

type NavHistory = { canGoBack: boolean; canGoForward: boolean; back: () => void; forward: () => void }

const NavHistoryContext = createContext<NavHistory | null>(null)

export function useNavHistory() {
  const ctx = useContext(NavHistoryContext)
  if (!ctx) throw new Error("useNavHistory must be used under <NavHistoryRoot>")
  return ctx
}

/**
 * The browser history index react-router's browser history keeps in `history.state`.
 * Absent under a memory router, which is what Storybook uses.
 */
function browserIndex(): number | undefined {
  const state = window.history.state as { idx?: unknown; key?: unknown } | null
  return state && typeof state.idx === "number" && typeof state.key === "string" ? state.idx : undefined
}

type Stack = { keys: (string | null)[]; index: number }

/** Where the current location sits in the session history, after a navigation of `type`. */
function advance(s: Stack, key: string, type: "PUSH" | "REPLACE" | "POP"): Stack {
  if (s.keys[s.index] === key) return s
  if (type === "PUSH") {
    const keys = [...s.keys.slice(0, s.index + 1), key]
    return { keys, index: keys.length - 1 }
  }
  if (type === "REPLACE") {
    const keys = [...s.keys]
    keys[s.index] = key
    return { keys, index: s.index }
  }
  const known = s.keys.indexOf(key)
  if (known >= 0) return { keys: s.keys, index: known }
  // A POP to an entry from before this page load (browser only): trust its index.
  const index = browserIndex() ?? Math.max(0, s.index - 1)
  const keys = [...s.keys]
  keys[index] = key
  return { keys, index }
}

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || el.closest("input, textarea, select, [contenteditable], .cm-editor") !== null)

/**
 * Root route: tracks the session history so back/forward can show whether they
 * lead anywhere, and binds ⌘[ / ⌘] on every screen. Works under both the memory
 * router (Storybook) and the browser router.
 */
export function NavHistoryRoot() {
  const location = useLocation()
  const type = useNavigationType()
  const navigate = useNavigate()
  const [stack, setStack] = useState<Stack>(() => {
    // After a reload the browser still holds the entries before this one.
    const start = browserIndex() ?? 0
    return { keys: [...Array<null>(start).fill(null), location.key], index: start }
  })

  useEffect(() => {
    setStack((s) => advance(s, location.key, type))
  }, [location.key, type])

  const value = useMemo<NavHistory>(
    () => ({
      canGoBack: stack.index > 0,
      canGoForward: stack.index < stack.keys.length - 1,
      back: () => navigate(-1),
      forward: () => navigate(1),
    }),
    [stack, navigate],
  )

  const latest = useRef(value)
  latest.current = value
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || (e.key !== "[" && e.key !== "]")) return
      // Editors use ⌘[ / ⌘] to change indentation.
      if (isEditable(e.target)) return
      // Keep the browser from leaving the app (or, in Storybook, the story).
      e.preventDefault()
      const nav = latest.current
      if (e.key === "[" && nav.canGoBack) nav.back()
      if (e.key === "]" && nav.canGoForward) nav.forward()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return (
    <NavHistoryContext.Provider value={value}>
      <Outlet />
    </NavHistoryContext.Provider>
  )
}
