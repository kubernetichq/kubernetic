// What a viewer changed of their sidebar: Pages dragged within and across a
// Profile's sections, hidden, or added, and the sections themselves moved,
// removed, or added. It is theirs alone, remembered per browser like the
// Profile they picked; the Profile itself, which everyone it is for shares, is
// changed through its form.

import { useCallback, useState, useSyncExternalStore } from "react"
import type { Profile } from "@/api/idp"

const STORAGE_KEY = "idp.sidebar"

export interface SidebarLayout {
  /** Each section's Pages in order, by the section's title: every section, as the viewer left it. */
  sections: Record<string, string[]>
  /** Pages of the Profile the viewer took off. One the Profile lists that is neither here nor in a section came later, and shows. */
  hidden: string[]
  /** Sections of the viewer's own, by title: ones the Profile doesn't have. */
  added?: string[]
  /** Sections of the Profile the viewer removed. */
  removed?: string[]
  /** The sections in the viewer's order, by title. Without it: the Profile's, then the viewer's own. */
  order?: string[]
}

export interface ArrangedSection {
  title: string
  pages: string[]
  /** It is the viewer's own, not the Profile's. */
  added?: boolean
}

/**
 * A Profile's sections as the viewer arranged them: the Profile's but those
 * they removed, and their own, in their order. A Page the Profile gained since
 * shows where the Profile lists it, and so does one left in a section the
 * Profile dropped; a section it gained comes after the one it follows there.
 */
export function arrangedSections(profile: Profile, layout?: SidebarLayout): ArrangedSection[] {
  const own: ArrangedSection[] = profile.spec.sections.map((s) => ({ title: s.title, pages: [...new Set(s.items.map((it) => it.page))] }))
  if (!layout) return own
  const removed = new Set(layout.removed)
  const shown = [
    ...own.filter((s) => !removed.has(s.title)),
    ...(layout.added ?? []).filter((t) => !own.some((s) => s.title === t)).map((title) => ({ title, pages: [], added: true })),
  ]
  const mine = (title: string) => (Object.hasOwn(layout.sections, title) ? layout.sections[title] : [])
  const known = new Set([...layout.hidden, ...shown.flatMap((s) => mine(s.title))])
  const sections = shown.map((s) => ({ ...s, pages: [...new Set([...mine(s.title), ...s.pages.filter((p) => !known.has(p))])] }))
  const order = layout.order
  if (!order) return sections
  const ordered = order.flatMap((t) => sections.filter((s) => s.title === t))
  sections.forEach((s, i) => {
    if (!order.includes(s.title)) ordered.splice(i ? ordered.indexOf(sections[i - 1]) + 1 : 0, 0, s)
  })
  return ordered
}

/** The layout that arranges `profile` as `sections`; undefined when that is the Profile's own arrangement. */
function layoutOf(profile: Profile, sections: ArrangedSection[]): SidebarLayout | undefined {
  const own = arrangedSections(profile)
  if (JSON.stringify(own) === JSON.stringify(sections.map((s) => ({ title: s.title, pages: s.pages })))) return undefined
  const placed = new Set(sections.flatMap((s) => s.pages))
  const titles = sections.map((s) => s.title)
  const theirs = own.map((s) => s.title)
  const added = titles.filter((t) => !theirs.includes(t))
  const removed = theirs.filter((t) => !titles.includes(t))
  const unmoved = [...theirs.filter((t) => titles.includes(t)), ...added]
  return {
    sections: Object.fromEntries(sections.map((s) => [s.title, s.pages])),
    hidden: [...new Set(own.flatMap((s) => s.pages))].filter((p) => !placed.has(p)),
    ...(added.length > 0 && { added }),
    ...(removed.length > 0 && { removed }),
    ...(titles.join("\n") !== unmoved.join("\n") && { order: titles }),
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
    if (s.title !== to.section) return { ...s, pages }
    const at = to.before === undefined ? -1 : pages.indexOf(to.before)
    return { ...s, pages: at < 0 ? [...pages, page] : [...pages.slice(0, at), page, ...pages.slice(at)] }
  })
  return layoutOf(profile, sections)
}

/** Takes `page` out of section `from`. */
export function hidePage(profile: Profile, layout: SidebarLayout | undefined, page: string, from: string): SidebarLayout | undefined {
  return layoutOf(
    profile,
    arrangedSections(profile, layout).map((s) => (s.title === from ? { ...s, pages: s.pages.filter((p) => p !== page) } : s)),
  )
}

/** Puts section `title` before the section `before` (omitted: last). */
export function moveSection(profile: Profile, layout: SidebarLayout | undefined, title: string, before?: string): SidebarLayout | undefined {
  if (before === title) return layout
  const all = arrangedSections(profile, layout)
  const section = all.find((s) => s.title === title)
  if (!section) return layout
  const rest = all.filter((s) => s !== section)
  const at = before === undefined ? -1 : rest.findIndex((s) => s.title === before)
  return layoutOf(profile, at < 0 ? [...rest, section] : [...rest.slice(0, at), section, ...rest.slice(at)])
}

/**
 * Adds an empty section `title` of the viewer's own, after the section
 * `after` (omitted: last). One of the Profile's they removed comes back so,
 * empty. Nothing changes when the sidebar has one of that title.
 */
export function addSection(profile: Profile, layout: SidebarLayout | undefined, title: string, after?: string): SidebarLayout | undefined {
  const all = arrangedSections(profile, layout)
  if (all.some((s) => s.title === title)) return layout
  const at = after === undefined ? -1 : all.findIndex((s) => s.title === after)
  const section = { title, pages: [] }
  return layoutOf(profile, at < 0 ? [...all, section] : [...all.slice(0, at + 1), section, ...all.slice(at + 1)])
}

/** Takes section `title` off, its Pages with it: "Add page" lists them again. */
export function removeSection(profile: Profile, layout: SidebarLayout | undefined, title: string): SidebarLayout | undefined {
  return layoutOf(
    profile,
    arrangedSections(profile, layout).filter((s) => s.title !== title),
  )
}

/**
 * Renames section `title` to `to`. One of the Profile's becomes the viewer's
 * own so, as if removed and added again with its Pages: what the Profile adds
 * to it later doesn't show. Nothing changes when the sidebar has one named `to`.
 */
export function renameSection(profile: Profile, layout: SidebarLayout | undefined, title: string, to: string): SidebarLayout | undefined {
  const all = arrangedSections(profile, layout)
  if (all.some((s) => s.title === to)) return layout
  return layoutOf(
    profile,
    all.map((s) => (s.title === title ? { ...s, title: to } : s)),
  )
}

type Stored = Record<string, SidebarLayout>

const isPages = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === "string")

function valid(v: unknown): v is SidebarLayout {
  const l = v as SidebarLayout | null
  const titles = (t: unknown) => t === undefined || isPages(t)
  return !!l && typeof l === "object" && isPages(l.hidden) && !!l.sections && typeof l.sections === "object" && Object.values(l.sections).every(isPages) && titles(l.added) && titles(l.removed) && titles(l.order)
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

const lockKey = (username: string) => `${STORAGE_KEY}.locked.${username}`

/** Remembers that `username` locked their sidebar in this browser, or no longer does. */
export function setSidebarLocked(username: string, locked: boolean) {
  try {
    if (locked) localStorage.setItem(lockKey(username), "true")
    else localStorage.removeItem(lockKey(username))
  } catch {
    // Storage unavailable: the lock lasts for this session only.
  }
}

/** Whether the viewer locked their sidebar (nothing of it is dragged or changed until they unlock it), remembered per browser, and how to say so. */
export function useSidebarLocked(username: string) {
  const [locked, setLocked] = useState(() => {
    try {
      return localStorage.getItem(lockKey(username)) === "true"
    } catch {
      return false
    }
  })
  const lock = useCallback(
    (to: boolean) => {
      setLocked(to)
      setSidebarLocked(username, to)
    },
    [username],
  )
  return [locked, lock] as const
}
