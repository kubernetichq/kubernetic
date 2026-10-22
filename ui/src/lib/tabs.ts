/**
 * The desktop app's tabs, remembered per browser (`idp.tabs`): each one's
 * screen, title and icon, and which is in front. Their histories aren't: a
 * tab reopens on its screen alone.
 */

const STORAGE_KEY = "idp.tabs"

export type SavedTab = { id: string; path: string; title?: string; icon?: string }
export type SavedTabs = { tabs: SavedTab[]; active: string }

const isTab = (t: unknown): t is SavedTab => {
  const v = t as SavedTab | null
  return !!v && typeof v.id === "string" && typeof v.path === "string" && v.path.startsWith("/")
}

export function loadTabs(): SavedTabs | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as SavedTabs | null
    if (!v || !Array.isArray(v.tabs) || typeof v.active !== "string") return undefined
    const tabs = v.tabs.filter(isTab)
    return tabs.length ? { tabs, active: v.active } : undefined
  } catch {
    return undefined
  }
}

export function saveTabs(tabs: SavedTabs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs))
  } catch {
    // Not remembered: the next launch opens one tab.
  }
}

export const newTabId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

/**
 * The window opens on the home screen (its link is `/`): there, before the
 * router reads the address, the tab in front when the app last ran takes its
 * place. A reload keeps the screen it was on.
 */
export function restoreTabLocation() {
  if (window.location.pathname !== "/" || window.location.search) return
  const saved = loadTabs()
  const tab = saved?.tabs.find((t) => t.id === saved.active)
  if (tab && tab.path !== "/") window.history.replaceState(null, "", tab.path)
}
