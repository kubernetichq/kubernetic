// What a viewer changed of their sidebar: Pages dragged within and across a
// Profile's sections, hidden, or added. It is theirs alone, remembered per
// browser like the Profile they picked; the Profile itself, which everyone it
// is for shares, is changed through its form.

import { useCallback, useSyncExternalStore } from "react"
import type { Profile } from "@/api/idp"

const STORAGE_KEY = "idp.sidebar"

export interface SidebarLayout {
  /** Each section's Pages in order, by the section's title: every section, as the viewer left it. */
  sections: Record<string, string[]>
  /** Pages of the Profile the viewer took off. One the Profile lists that is neither here nor in a section came later, and shows. */
  hidden: string[]
}

export interface ArrangedSection {
  title: string
  pages: string[]
}

/**
 * A Profile's sections as the viewer arranged them. The sections are always
 * the Profile's own, in its order; a Page the Profile gained since shows where
 * the Profile lists it, and so does one left in a section the Profile dropped.
 */
export function arrangedSections(profile: Profile, layout?: SidebarLayout): ArrangedSection[] {
  const own = profile.spec.sections.map((s) => ({ title: s.title, pages: [...new Set(s.items.map((it) => it.page))] }))
  if (!layout) return own
  const mine = (title: string) => (Object.hasOwn(layout.sections, title) ? layout.sections[title] : [])
  const known = new Set([...layout.hidden, ...own.flatMap((s) => mine(s.title))])
  return own.map((s) => ({ title: s.title, pages: [...new Set([...mine(s.title), ...s.pages.filter((p) => !known.has(p))])] }))
}

/** The layout that arranges `profile` as `sections`; undefined when that is the Profile's own arrangement. */
function layoutOf(profile: Profile, sections: ArrangedSection[]): SidebarLayout | undefined {
  const own = arrangedSections(profile)
  if (JSON.stringify(own) === JSON.stringify(sections)) return undefined
  const placed = new Set(sections.flatMap((s) => s.pages))
  return {
    sections: Object.fromEntries(sections.map((s) => [s.title, s.pages])),
    hidden: [...new Set(own.flatMap((s) => s.pages))].filter((p) => !placed.has(p)),
  }
}

/**
 * Puts `page` in section `to.section`, before the Page `to.before` (omitted:
 * last), taking it out of section `from`. Without `from` it is added: a Page
 * the sidebar didn't show.
 */
export function movePage(profile: Profile, layout: SidebarLayout | undefined, page: string, from: string | undefined, to: { section: string; before?: string }): SidebarLayout | undefined {
  if (from === to.section && to.before === page) return layout
  const sections = arrangedSections(profile, layout).map((s) => {
    if (s.title !== from && s.title !== to.section) return s
    const pages = s.pages.filter((p) => p !== page)
    if (s.title !== to.section) return { title: s.title, pages }
    const at = to.before === undefined ? -1 : pages.indexOf(to.before)
    return { title: s.title, pages: at < 0 ? [...pages, page] : [...pages.slice(0, at), page, ...pages.slice(at)] }
  })
  return layoutOf(profile, sections)
}

/** Takes `page` out of section `from`. */
export function hidePage(profile: Profile, layout: SidebarLayout | undefined, page: string, from: string): SidebarLayout | undefined {
  return layoutOf(
    profile,
    arrangedSections(profile, layout).map((s) => (s.title === from ? { title: s.title, pages: s.pages.filter((p) => p !== page) } : s)),
  )
}

type Stored = Record<string, SidebarLayout>

const isPages = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === "string")

function valid(v: unknown): v is SidebarLayout {
  const l = v as SidebarLayout | null
  return !!l && typeof l === "object" && isPages(l.hidden) && !!l.sections && typeof l.sections === "object" && Object.values(l.sections).every(isPages)
}

function stored(): Stored {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")
    return v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, l]) => valid(l))) as Stored : {}
  } catch {
    return {}
  }
}

let layouts: Stored | undefined
const listeners = new Set<() => void>()
const snapshot = () => (layouts ??= stored())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

// A viewer's layouts are their own, and of one Profile each.
const keyOf = (username: string, profile: string) => `${username}/${profile}`

/** Remembers `layout` as what `username` made of the Profile `profile`; undefined forgets it, and the Profile's own arrangement is back. */
export function setSidebarLayout(username: string, profile: string, layout: SidebarLayout | undefined) {
  const { [keyOf(username, profile)]: _, ...rest } = snapshot()
  layouts = layout ? { ...rest, [keyOf(username, profile)]: layout } : rest
  try {
    if (Object.keys(layouts).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(layouts))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage unavailable: the layout lasts for this session only.
  }
  listeners.forEach((l) => l())
}

/** What the viewer changed of a Profile's sidebar, remembered per browser, and how to change it. Undefined: nothing, the Profile lays it out. */
export function useSidebarLayout(username: string | undefined, profile: string | undefined) {
  const all = useSyncExternalStore(subscribe, snapshot)
  const layout = username && profile ? all[keyOf(username, profile)] : undefined
  const set = useCallback((l: SidebarLayout | undefined) => username && profile && setSidebarLayout(username, profile, l), [username, profile])
  return [layout, set] as const
}
