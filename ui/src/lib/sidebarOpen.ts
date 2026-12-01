import { useEffect, useSyncExternalStore } from "react"

const STORAGE_KEY = "idp.sidebar.open"

/**
 * Whether the sidebar is out, remembered per browser. Kept here rather than in
 * the sidebar's provider: the desktop app's window bar (`WindowBar`), outside
 * `AppShell`, has its button too.
 */
let open: boolean | undefined
/** How many sidebars are mounted: none on a screen outside `AppShell` (the Studio's), which the window bar's button leaves alone. */
let present = 0
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

function stored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "false"
  } catch {
    return true
  }
}

const isOpen = () => (open ??= stored())

export function setSidebarOpen(next: boolean) {
  if (next === isOpen()) return
  open = next
  try {
    if (next) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, "false")
  } catch {
    // Storage unavailable: it lasts for this session only.
  }
  notify()
}

export const toggleSidebarOpen = () => setSidebarOpen(!isOpen())

export const useSidebarOpen = () => useSyncExternalStore(subscribe, isOpen)

/** Whether the screen has a sidebar to show or hide. */
export const useSidebarPresent = () => useSyncExternalStore(subscribe, () => present > 0)

/** Says the screen has a sidebar, while the caller is mounted. */
export function useSidebarHere() {
  useEffect(() => {
    present++
    notify()
    return () => {
      present--
      notify()
    }
  }, [])
}
