import { DndContext, PointerSensor, useDraggable, useSensor, useSensors } from "@dnd-kit/core"
import { restrictToVerticalAxis } from "@dnd-kit/modifiers"
import { ArrowDown, ArrowUp, ExternalLink, EyeOff, FilePlus, ListPlus, Lock, LockOpen, Pencil, Plus, RotateCcw, Settings2, TextCursorInput, Trash2 } from "lucide-react"
import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react"
import { Link, NavLink, useMatch, useNavigate } from "react-router"
import { useAccess, useCan } from "@/api/hooks"
import { HUB_CLUSTER, IDP_GROUP, type Page } from "@/api/idp"
import { IDP_TYPES, useFormOf, useManageProfilesLink, useVisiblePages } from "@/api/idpHooks"
import { useProfileState } from "@/app/profile"
import { useScope } from "@/app/scope"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent,
  ContextMenuSubTrigger, ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Input } from "@/components/ui/input"
import {
  SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton,
  useSidebar,
} from "@/components/ui/sidebar"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { FAVORITES, favoritePath, favoritePattern, isLink } from "@/lib/favorites"
import { embedded, frameZoom } from "@/lib/frame"
import { isBuiltIn, refOf } from "@/lib/k8s"
import { navSections, type NavEntry } from "@/lib/profile"
import { paths, type NewPageState } from "@/lib/routing"
import { addSection, arrangedSections, hidePage, movePage, moveSection, removeSection, renameSection } from "@/lib/sidebarLayout"
import { cn } from "@/lib/utils"
import { FormDialog } from "./FormDialog"

/**
 * Hovered, an entry says what its Page is for (its description); collapsed to
 * icons, its name first. `quiet` keeps that to itself (while one is dragged).
 */
export function NavItem({
  to,
  match = to,
  tooltip,
  description,
  quiet,
  children,
}: {
  to: string
  /** The screens it is the entry of, where `to` is only one of them. */
  match?: string
  tooltip: string
  description?: string
  quiet?: boolean
  children: ReactNode
}) {
  const active = !!useMatch({ path: decodeURIComponent(match), end: false })
  const { state, isMobile } = useSidebar()
  const collapsed = state === "collapsed"
  return (
    <SidebarMenuButton
      asChild
      isActive={active}
      tooltip={{
        hidden: isMobile || quiet || !(collapsed || description),
        children: (
          <span className="flex flex-col gap-0.5">
            {collapsed && <span className="font-medium">{tooltip}</span>}
            {description && <span className={collapsed ? "text-muted-foreground" : undefined}>{description}</span>}
          </span>
        ),
      }}
    >
      {/* Not the browser's own drag of a link: the sidebar's. */}
      <NavLink to={to} draggable={false}>
        {children}
      </NavLink>
    </SidebarMenuButton>
  )
}

/** Where a dragged Page would land: before the `index`th of the section's entries (their count: last). */
interface Drop {
  section: string
  index: number
}

/** What was right-clicked: an entry, a section, or neither (the sidebar itself). */
interface Target {
  section?: string
  index?: number
  entry?: NavEntry
}

/** The entry being dragged, how far from where it was, and where it would land. */
interface Drag {
  section: string
  index: number
  entry: NavEntry
  /** How far it is from its place, and how far a row is from the next: the others give way by that much. */
  dy: number
  pitch: number
  drop: Drop
}

/** The section being dragged, how far from where it was, and where among the sections it would land. */
interface Lift {
  title: string
  index: number
  dy: number
  /** Its height: the sections it passes give way by that much. */
  pitch: number
  drop: number
}

/** A section being named in its place: a new one (after the section `after`, else last), or the one to `rename`. */
interface Naming {
  rename?: string
  after?: string
}

/**
 * Where the rows were as the drag began, from the top of the sections (which
 * scroll with them). They stay there under the drag: giving way is a
 * transform, so what the dragged entry is nearest never shifts under it.
 */
interface Geometry {
  /** Each entry, and an empty section's placeholder (no `index`). */
  rows: { section: string; index?: number; top: number; height: number }[]
  /** The dragged entry's middle, and the pointer's distance from it. */
  origin: number
  grab: number
}

/**
 * Which way a row gives way to the entry dragged from `o` to before `d`
 * (each a section's position and an entry's in it): -1 up a row, 1 down one.
 * `i` is -1 for a section's title, and for the placeholder of an empty one.
 * The entries between where it was and where it would land close the gap it
 * left and open one for it, titles of the sections on the way with them.
 */
function wayOf(o: { s: number; i: number }, d: { s: number; i: number }, s: number, i: number): number {
  if (d.s === o.s) {
    if (s !== o.s || i < 0) return 0
    return i > o.i && i < d.i ? -1 : i >= d.i && i < o.i ? 1 : 0
  }
  const down = d.s > o.s
  if (s === o.s) return down ? (i > o.i ? -1 : 0) : i < o.i ? 1 : 0
  if (s === d.s) return down ? (i < d.i ? -1 : 0) : i >= d.i ? 1 : 0
  return s > Math.min(o.s, d.s) && s < Math.max(o.s, d.s) ? (down ? -1 : 1) : 0
}

// dnd-kit keeps the click that ends a drag from React, so the link under it would load the page as a plain anchor.
const swallowClick = (e: MouseEvent) => e.preventDefault()

function PageEntry({
  section,
  index,
  entry,
  to,
  draggable,
  quiet,
  lifted,
  style,
  onContextMenu,
}: {
  section: string
  index: number
  entry: NavEntry
  /** Where it leads. */
  to: string
  draggable: boolean
  quiet: boolean
  /** It is the one dragged. */
  lifted: boolean
  style?: CSSProperties
  onContextMenu: (e: ReactMouseEvent) => void
}) {
  const drag = useDraggable({ id: `${section}\n${entry.page}`, data: { section, index, entry }, disabled: !draggable })
  return (
    <SidebarMenuItem
      ref={drag.setNodeRef}
      data-nav-row
      data-section={section}
      data-index={index}
      style={style}
      // Dragged, it is the row itself that moves, over the others: no box, no shadow, no copy, and no highlight of its own.
      className={cn(lifted && "z-10 rounded-md bg-sidebar **:data-[sidebar=menu-button]:bg-transparent!")}
      onContextMenu={onContextMenu}
      {...drag.listeners}
    >
      <NavItem to={to} match={isLink(entry.page) ? favoritePattern(entry.page) : undefined} tooltip={entry.title} description={entry.description} quiet={quiet}>
        <DynamicIcon name={entry.icon ?? (isLink(entry.page) ? "star" : undefined)} />
        <span>{entry.title}</span>
      </NavItem>
    </SidebarMenuItem>
  )
}

/**
 * A section's title, typed in its place. Enter, or leaving it, keeps a name
 * the sidebar doesn't have yet (`onDone` gets it); Esc, or none, doesn't.
 */
function SectionName({ initial = "", taken, onDone }: { initial?: string; taken: (title: string) => boolean; onDone: (title?: string) => void }) {
  const [value, setValue] = useState(initial)
  const done = useRef(false)
  const title = value.trim()
  const invalid = title !== initial && taken(title)
  const finish = (t?: string) => {
    if (done.current) return
    done.current = true
    onDone(t)
  }
  return (
    <Input
      autoFocus
      aria-label="Section name"
      aria-invalid={invalid}
      title={invalid ? "The sidebar has a section of that name" : undefined}
      placeholder="Section name"
      value={value}
      className="h-6 px-1.5 text-xs md:text-xs"
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter" && title && !invalid) finish(title)
        if (e.key === "Escape") finish()
      }}
      onBlur={() => finish(title && !invalid ? title : undefined)}
    />
  )
}

function Section({
  title,
  index,
  empty,
  taken,
  draggable,
  lifted,
  style,
  rowStyle,
  name,
  onContextMenu,
  children,
}: {
  title: string
  index: number
  empty: boolean
  /** The dragged entry would land in it, empty as it is: it takes the placeholder's place. */
  taken: boolean
  /** By its title, the whole of it. */
  draggable: boolean
  /** It is the one dragged. */
  lifted: boolean
  /** How it follows the pointer, or gives way to the section dragged. */
  style?: CSSProperties
  /** How its title (and placeholder) give way to the dragged entry. */
  rowStyle?: CSSProperties
  /** In place of its title, while it is renamed. */
  name?: ReactNode
  onContextMenu: (e: ReactMouseEvent) => void
  children: ReactNode
}) {
  const drag = useDraggable({ id: `\n${title}`, data: { title, index }, disabled: !draggable || !!name })
  return (
    <SidebarGroup ref={drag.setNodeRef} data-nav-section style={style} className={cn(lifted && "z-10 bg-sidebar")} onContextMenu={onContextMenu}>
      <SidebarGroupLabel style={rowStyle} {...drag.listeners}>
        {name ?? title}
      </SidebarGroupLabel>
      <SidebarMenu>
        {children}
        {empty && (
          <li
            data-nav-row
            data-section={title}
            style={rowStyle}
            className={cn("rounded-md border border-dashed px-2 py-1.5 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden", taken && "opacity-0")}
          >
            No pages: drag one here
          </li>
        )}
      </SidebarMenu>
    </SidebarGroup>
  )
}

/**
 * "Add page" and its menu: the Pages the sidebar doesn't show, to pick one to
 * add, under a box that narrows them by title or name. A letter typed while it
 * is open goes to the box wherever the focus is (the pointer moves it), Enter
 * there takes the first left, and ↓ goes on to the list. With `onNew`, the
 * last entry makes a new Page instead, titled what was typed.
 */
function AddPageMenu({ pages, disabled, onAdd, onNew }: { pages: Page[]; disabled: boolean; onAdd: (page: string) => void; onNew?: (title?: string) => void }) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState("")
  const box = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const q = filter.trim().toLowerCase()
  const shown = pages.filter((p) => [p.spec.title, p.metadata.name, ...(p.spec.keywords ?? [])].some((n) => n.toLowerCase().includes(q)))
  // A letter is the filter's, not the menu's own jump to an entry by its first letters.
  const typed = (e: ReactKeyboardEvent) => {
    if (!open || e.target === box.current || e.key.length !== 1 || e.key === " " || e.metaKey || e.ctrlKey || e.altKey) return
    e.preventDefault()
    e.stopPropagation()
    setFilter((f) => f + e.key)
    box.current?.focus()
  }
  return (
    <ContextMenuSub
      open={open}
      onOpenChange={(to) => {
        setOpen(to)
        setFilter("")
      }}
    >
      <ContextMenuSubTrigger disabled={disabled} onKeyDown={typed}>
        <Plus /> Add page
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="w-56">
        <div ref={list} onKeyDownCapture={typed}>
          <div className="sticky -top-1 z-10 -mx-1 -mt-1 mb-1 border-b bg-popover p-1">
            <Input
              ref={box}
              autoFocus
              aria-label="Filter pages"
              placeholder="Filter pages…"
              value={filter}
              className="h-7 border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-0 md:text-sm dark:bg-transparent"
              onChange={(e) => setFilter(e.target.value)}
              // The menu's keys aren't the box's: only Esc (which closes it) and Tab are left to the menu.
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Tab") return
                e.stopPropagation()
                if (e.key === "ArrowDown") {
                  e.preventDefault()
                  list.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus()
                }
                if (e.key === "Enter") list.current?.querySelector<HTMLElement>("[role=menuitem]")?.click()
              }}
            />
          </div>
          {shown.map((p) => (
            <ContextMenuItem key={p.metadata.name} onSelect={() => onAdd(p.metadata.name)}>
              <DynamicIcon name={p.spec.icon} /> <span className="truncate">{p.spec.title}</span>
            </ContextMenuItem>
          ))}
          {!shown.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">{pages.length ? "No pages match" : "Every page is in the sidebar"}</p>}
          {onNew && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => onNew(filter.trim() || undefined)}>
                <FilePlus /> <span className="truncate">{filter.trim() ? `New page “${filter.trim()}”` : "New page…"}</span>
              </ContextMenuItem>
            </>
          )}
        </div>
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/**
 * The sidebar's Pages, laid out by the active Profile, and the user's to
 * arrange: an entry is dragged within its section or to another, a section by
 * its title, and a right click anywhere hides an entry, adds those the sidebar
 * doesn't show, adds, renames or removes a section, and resets. A screen
 * starred in the top bar (`app/favorites`) is an entry of Favorites, dragged
 * and hidden as the rest. Locked (the
 * menu's last entry) none of that is offered, and a drag only says so.
 * What they change is their own, remembered per browser (`lib/sidebarLayout`):
 * the Profile, which everyone it is for shares, is changed through its form,
 * which the menu opens for those allowed to.
 * `children` come after the Pages (the Explore section).
 */
export function SidebarNav({ children }: { children?: ReactNode }) {
  const { pages, isPending, loadingAccess } = useVisiblePages()
  const { active, layout, arrange, locked, lock, isPending: loadingProfiles } = useProfileState()
  const { isMobile, state } = useSidebar()
  const { scope } = useScope()
  // A starred screen that isn't a Page is looked at through the scope, as a Page is.
  const pathOf = (entry: NavEntry) => (isLink(entry.page) ? favoritePath(entry.page, scope.cluster) : paths.page(entry.page))
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const [drag, setDrag] = useState<Drag | null>(null)
  const [target, setTarget] = useState<Target>({})
  const [editing, setEditing] = useState(false)
  const [lift, setLift] = useState<Lift | null>(null)
  // The section being named, and the one to name once the menu that asked has closed (which takes the focus back).
  const [naming, setNaming] = useState<Naming | null>(null)
  const toName = useRef<Naming>(undefined)
  // The sections, which a dragged entry stays among; the drag as it began, and as the pointer last left it.
  const range = useRef<HTMLDivElement>(null)
  const geometry = useRef<Geometry>(undefined)
  const latest = useRef<{ from: Pick<Drag, "section" | "index" | "entry">; drop: Drop }>(undefined)
  // The sections as a drag of one began (from the top of them all), the pointer's distance from its top, and where it would land.
  const lifting = useRef<{ groups: { top: number; height: number }[]; title: string; index: number; grab: number; drop: number }>(undefined)
  const untrack = useRef<() => void>(undefined)
  // The row a drag was tried on while the sidebar is locked (where it is among the sections): it says why nothing moved, a moment past letting go.
  const [refused, setRefused] = useState<{ top: number; height: number } | null>(null)
  const unrefuse = useRef<ReturnType<typeof setTimeout>>(undefined)

  // A section the user emptied stays, to drag a Page back into, and so does one of their own; one of the Profile's with nothing they may see is left out, as ever.
  // Favorites is only what was starred: with nothing to show, it isn't there.
  const sections = useMemo(() => {
    if (!layout) return navSections(active, pages)
    const own = new Set(navSections(active, pages).map((s) => s.title))
    return navSections(active, pages, layout, true).filter((s) => s.items.length || (s.title !== FAVORITES && (s.added || own.has(s.title))))
  }, [active, pages, layout])
  const hidden = useMemo(() => {
    const shown = new Set(sections.flatMap((s) => s.items.map((it) => it.page)))
    return pages.filter((p) => !shown.has(p.metadata.name))
  }, [sections, pages])

  const manage = useManageProfilesLink()
  const access = useAccess()
  const navigate = useNavigate()
  const form = useFormOf(active)
  // Changing a built-in saves a copy of it, which takes `create` (see `ResourceActions`).
  const canEdit = useCan(active && isBuiltIn(active) ? "create" : form ? "patch" : "update", active && { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "profiles", namespaced: false })

  const itemsOf = (section: string | undefined) => sections.find((s) => s.title === section)?.items ?? []
  const move = (page: string, from: string | undefined, section: string, index: number) => active && arrange(movePage(active, layout, page, from, { section, before: itemsOf(section)[index]?.page }))
  // Dropped where it already is (before itself, or before the next one), nothing moves.
  const moves = (from: { section: string; index: number }, d: Drop) => !(d.section === from.section && (d.index === from.index || d.index === from.index + 1))

  // Where the pointer has the dragged entry: no further than the first and last rows, landing by the row it is nearest
  // (above its middle before it, below it after; first in an empty section).
  const place = (y: number) => {
    const g = geometry.current
    const box = range.current
    const at = latest.current
    if (!g || !box || !at) return
    const last = g.rows[g.rows.length - 1]
    // Past the edge of what the sidebar shows of them (it scrolls), the pointer means the very first or last.
    const shown = box.closest("[data-sidebar=content]")?.getBoundingClientRect()
    const to = shown && y > shown.bottom ? Infinity : shown && y < shown.top ? -Infinity : y - box.getBoundingClientRect().top - g.grab
    const mid = Math.min(Math.max(to, g.rows[0].top), last.top + last.height)
    const off = (r: Geometry["rows"][number]) => Math.abs(r.top + r.height / 2 - mid)
    const near = g.rows.reduce((a, r) => (off(r) < off(a) ? r : a))
    const drop = { section: near.section, index: near.index === undefined ? 0 : near.index + (mid > near.top + near.height / 2 ? 1 : 0) }
    latest.current = { ...at, drop }
    // The app's pixels aren't the page's in a zoomed box.
    setDrag((d) => d && { ...d, dy: (mid - g.origin) / frameZoom(), drop })
  }

  const beginDrag = (from: Pick<Drag, "section" | "index" | "entry">, y: number) => {
    const box = range.current
    if (!box) return
    const top = box.getBoundingClientRect().top
    let pitch = 0
    const rows = [...box.querySelectorAll<HTMLElement>("[data-nav-row]")].map((el) => {
      const r = el.getBoundingClientRect()
      const index = el.dataset.index === undefined ? undefined : Number(el.dataset.index)
      if (el.dataset.section === from.section && index === from.index) pitch = el.offsetHeight + (parseFloat(getComputedStyle(el.parentElement!).rowGap) || 0)
      return { section: el.dataset.section!, index, top: r.top - top, height: r.height }
    })
    const own = rows.find((r) => r.section === from.section && r.index === from.index)
    if (!own) return
    const origin = own.top + own.height / 2
    geometry.current = { rows, origin, grab: y - top - origin }
    latest.current = { from, drop: { section: from.section, index: from.index } }
    setDrag({ ...from, dy: 0, pitch, drop: { section: from.section, index: from.index } })
    track(box, y, place)
  }

  // The pointer is followed here, not through dnd-kit: what it knows when the button is let go is a frame old, and
  // a flick to the end would land short of it. The sidebar scrolling under a still pointer moves what is dragged too.
  const track = (box: HTMLElement, y: number, to: (y: number) => void) => {
    const follow = (e: PointerEvent) => to((y = e.clientY))
    const scrolled = () => to(y)
    const scroller = box.closest("[data-sidebar=content]")
    document.addEventListener("pointermove", follow, true)
    document.addEventListener("pointerup", follow, true)
    scroller?.addEventListener("scroll", scrolled)
    document.addEventListener("click", swallowClick, true)
    untrack.current = () => {
      document.removeEventListener("pointermove", follow, true)
      document.removeEventListener("pointerup", follow, true)
      scroller?.removeEventListener("scroll", scrolled)
      setTimeout(() => document.removeEventListener("click", swallowClick, true), 50)
    }
  }

  const refuse = (grabbed: Element) => {
    const box = range.current
    const row = grabbed.closest("[data-nav-row], [data-sidebar=group-label]")
    if (!box || !row) return
    clearTimeout(unrefuse.current)
    const r = row.getBoundingClientRect()
    setRefused({ top: (r.top - box.getBoundingClientRect().top) / frameZoom(), height: r.height / frameZoom() })
    document.addEventListener("click", swallowClick, true)
    untrack.current = () => setTimeout(() => document.removeEventListener("click", swallowClick, true), 50)
  }

  const endDrag = (drop: boolean) => {
    const at = latest.current
    if (refused) unrefuse.current = setTimeout(() => setRefused(null), 1500)
    untrack.current?.()
    untrack.current = geometry.current = latest.current = undefined
    if (drop && at && moves(at.from, at.drop)) move(at.from.entry.page, at.from.section, at.drop.section, at.drop.index)
    setDrag(null)
  }

  // Where the pointer has the dragged section: no further than the first and the last, landing past each one whose
  // middle its leading edge has crossed.
  const placeSection = (y: number) => {
    const g = lifting.current
    const box = range.current
    if (!g || !box) return
    const own = g.groups[g.index]
    const last = g.groups[g.groups.length - 1]
    const shown = box.closest("[data-sidebar=content]")?.getBoundingClientRect()
    const to = shown && y > shown.bottom ? Infinity : shown && y < shown.top ? -Infinity : y - box.getBoundingClientRect().top - g.grab
    const top = Math.min(Math.max(to, g.groups[0].top), last.top + last.height - own.height)
    const edge = top > own.top ? top + own.height : top
    const drop = g.groups.filter((r, i) => i !== g.index && r.top + r.height / 2 < edge).length
    g.drop = drop
    setLift((l) => l && { ...l, dy: (top - own.top) / frameZoom(), drop })
  }

  const beginLift = ({ title, index }: { title: string; index: number }, y: number) => {
    const box = range.current
    if (!box) return
    const top = box.getBoundingClientRect().top
    const els = [...box.querySelectorAll<HTMLElement>("[data-nav-section]")]
    const groups = els.map((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top - top, height: r.height }
    })
    if (!groups[index]) return
    lifting.current = { groups, title, index, grab: y - top - groups[index].top, drop: index }
    setLift({ title, index, dy: 0, pitch: els[index].offsetHeight, drop: index })
    track(box, y, placeSection)
  }

  const endLift = (drop: boolean) => {
    const at = lifting.current
    untrack.current?.()
    untrack.current = lifting.current = undefined
    if (drop && at && at.drop !== at.index && active) arrange(moveSection(active, layout, at.title, sections.filter((s) => s.title !== at.title)[at.drop]?.title))
    setLift(null)
  }

  // A section follows the pointer whole, and those it passes give way by its height.
  const liftWay = (index: number): CSSProperties | undefined => {
    if (!lift) return undefined
    if (index === lift.index) return { transform: `translateY(${lift.dy}px)` }
    const way = index > lift.index && index <= lift.drop ? -1 : index < lift.index && index >= lift.drop ? 1 : 0
    return { transform: way ? `translateY(${way * lift.pitch}px)` : undefined, transition: "transform 150ms ease" }
  }

  // How each row gives way to the dragged entry, live: the entry itself follows the pointer.
  const order = new Map(sections.map((s, i) => [s.title, i]))
  const giveWay = (section: string, index: number): CSSProperties | undefined => {
    if (!drag) return undefined
    if (section === drag.section && index === drag.index) return { transform: `translateY(${drag.dy}px)` }
    // In an empty section it takes the placeholder's place: no row opens for it, the one it left only closes.
    if (!itemsOf(drag.drop.section).length) return { transform: section === drag.section && index > drag.index ? `translateY(${-drag.pitch}px)` : undefined, transition: "transform 150ms ease" }
    const way = moves(drag, drag.drop) ? wayOf({ s: order.get(drag.section)!, i: drag.index }, { s: order.get(drag.drop.section)!, i: drag.drop.index }, order.get(section)!, index) : 0
    return { transform: way ? `translateY(${way * drag.pitch}px)` : undefined, transition: "transform 150ms ease" }
  }
  // A Page the sidebar doesn't show goes after the entry clicked, else last in the section clicked, else in the last section.
  const addTo = target.section ?? sections.at(-1)?.title
  const count = itemsOf(target.section).length
  // The section clicked, when it wasn't one of its entries.
  const at = target.entry ? -1 : sections.findIndex((s) => s.title === target.section)
  const taken = (title: string) => !!active && arrangedSections(active, layout).some((s) => s.title === title)
  const named = (title?: string) => {
    if (title && active && naming) arrange(naming.rename === undefined ? addSection(active, layout, title, naming.after) : renameSection(active, layout, naming.rename, title))
    setNaming(null)
  }
  // A new section's place, while it is named: after the one clicked, else last.
  const newAfter = naming && naming.rename === undefined ? (sections.some((s) => s.title === naming.after) ? naming.after : sections.at(-1)?.title) : undefined
  const newSection = naming && naming.rename === undefined && (
    <SidebarGroup key={"\n"}>
      <SidebarGroupLabel>
        <SectionName taken={taken} onDone={named} />
      </SidebarGroupLabel>
    </SidebarGroup>
  )

  if (isPending || loadingAccess || loadingProfiles) {
    return (
      <SidebarContent className="group-data-[collapsible=icon]:overflow-auto">
        <SidebarGroup>
          {Array.from({ length: 6 }).map((_, i) => (
            <SidebarMenuSkeleton key={i} showIcon />
          ))}
        </SidebarGroup>
        {children}
      </SidebarContent>
    )
  }
  return (
    <ContextMenu>
      {/* Without a Profile there is nothing to arrange: the browser's own menu. */}
      <ContextMenuTrigger asChild disabled={!active && !manage}>
        {/* Collapsed to icons, the nav still scrolls when it outgrows the viewport. */}
        <SidebarContent className="group-data-[collapsible=icon]:overflow-auto" onContextMenuCapture={() => setTarget({})}>
          <DndContext
            sensors={sensors}
            modifiers={[restrictToVerticalAxis]}
            // Near an edge the sidebar scrolls, never the page behind it.
            autoScroll={{ canScroll: (el) => el.matches("[data-sidebar=content]") }}
            onDragStart={({ active: a, activatorEvent }) => {
              if (locked) return refuse(activatorEvent.target as Element)
              const y = (activatorEvent as PointerEvent).clientY
              if (a.data.current?.entry) beginDrag(a.data.current as Pick<Drag, "section" | "index" | "entry">, y)
              else beginLift(a.data.current as { title: string; index: number }, y)
            }}
            onDragEnd={() => (lifting.current ? endLift(true) : endDrag(true))}
            onDragCancel={() => (lifting.current ? endLift(false) : endDrag(false))}
          >
            {/* While one is dragged the others take no pointer: none lights up as it passes. */}
            <div ref={range} className={cn("relative", (drag || lift) && "pointer-events-none")}>
              {refused && (
                <Tooltip open>
                  <TooltipTrigger asChild>
                    <span className="pointer-events-none absolute inset-x-0" style={{ top: refused.top, height: refused.height }} />
                  </TooltipTrigger>
                  <TooltipContent side="right">The sidebar is locked: right-click it to unlock</TooltipContent>
                </Tooltip>
              )}
              {newSection && newAfter === undefined && newSection}
              {/* With every section removed there is little left to right-click: the ways back are in plain sight. */}
              {active && layout && !sections.length && !naming && (
                <SidebarGroup>
                  <SidebarGroupLabel>No sections</SidebarGroupLabel>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton tooltip="New section" className="text-muted-foreground" onClick={() => setNaming({})}>
                        <ListPlus /> <span>New section</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton tooltip={`Reset to “${active.spec.displayName}”`} className="text-muted-foreground" onClick={() => arrange(undefined)}>
                        <RotateCcw /> <span>Reset to “{active.spec.displayName}”</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarGroup>
              )}
              {sections.map((section, index) => [
                <Section
                  key={section.title}
                  title={section.title}
                  index={index}
                  empty={!section.items.length}
                  taken={drag?.drop.section === section.title}
                  // Collapsed to icons there is no title to take it by.
                  draggable={!!active && !isMobile && state === "expanded"}
                  lifted={lift?.index === index}
                  style={liftWay(index)}
                  rowStyle={giveWay(section.title, -1)}
                  name={naming?.rename === section.title ? <SectionName initial={section.title} taken={taken} onDone={named} /> : undefined}
                  onContextMenu={() => setTarget((t) => (t.entry ? t : { section: section.title }))}
                >
                  {section.items.map((it, i) => (
                    <PageEntry
                      key={it.page}
                      section={section.title}
                      index={i}
                      entry={it}
                      to={pathOf(it)}
                      // A Profile's sections are arranged; the Pages of a user with none are only listed.
                      draggable={!!active && !isMobile}
                      quiet={!!drag || !!lift || !!refused}
                      lifted={drag?.section === section.title && drag.index === i}
                      style={giveWay(section.title, i)}
                      onContextMenu={() => setTarget({ section: section.title, index: i, entry: it })}
                    />
                  ))}
                </Section>,
                newAfter === section.title && newSection,
              ])}
            </div>
          </DndContext>
          {children}
        </SidebarContent>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="w-56"
        onCloseAutoFocus={(e) => {
          if (!toName.current) return
          e.preventDefault()
          setNaming(toName.current)
          toName.current = undefined
        }}
      >
        {target.entry && target.section !== undefined && target.index !== undefined && ((active && !locked) || !embedded()) && (
          <>
            {/* The link's own menu gave way to this one. In a box on another page the URL isn't the app's. */}
            {!embedded() && (
              <ContextMenuItem asChild>
                <Link to={pathOf(target.entry)} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open in new tab
                </Link>
              </ContextMenuItem>
            )}
            {active && !locked && (
              <>
                <ContextMenuItem disabled={target.index === 0} onSelect={() => move(target.entry!.page, target.section, target.section!, target.index! - 1)}>
                  <ArrowUp /> Move up
                </ContextMenuItem>
                <ContextMenuItem disabled={target.index === count - 1} onSelect={() => move(target.entry!.page, target.section, target.section!, target.index! + 2)}>
                  <ArrowDown /> Move down
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => arrange(hidePage(active, layout, target.entry!.page, target.section!))}>
                  <EyeOff /> Hide from sidebar
                </ContextMenuItem>
              </>
            )}
            {(active || manage) && <ContextMenuSeparator />}
          </>
        )}
        {active && !locked && at >= 0 && (
          <>
            <ContextMenuItem disabled={at === 0} onSelect={() => arrange(moveSection(active, layout, target.section!, sections[at - 1].title))}>
              <ArrowUp /> Move section up
            </ContextMenuItem>
            <ContextMenuItem disabled={at === sections.length - 1} onSelect={() => arrange(moveSection(active, layout, target.section!, sections[at + 2]?.title))}>
              <ArrowDown /> Move section down
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => (toName.current = { rename: target.section })}>
              <TextCursorInput /> Rename section
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => arrange(removeSection(active, layout, target.section!))}>
              <Trash2 /> Remove section
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        {active && !locked && (
          <>
            <AddPageMenu
              pages={hidden}
              disabled={(!hidden.length && !access?.studio) || addTo === undefined}
              onAdd={(page) => move(page, undefined, addTo!, target.index === undefined ? Infinity : target.index + 1)}
              onNew={
                access?.studio
                  ? (title) => {
                      const before = target.index === undefined ? undefined : itemsOf(addTo)[target.index + 1]?.page
                      navigate(paths.newPage(title), { state: { addTo: { section: addTo!, before } } satisfies NewPageState })
                    }
                  : undefined
              }
            />
            <ContextMenuItem onSelect={() => (toName.current = { after: target.section })}>
              <ListPlus /> New section
            </ContextMenuItem>
            <ContextMenuItem disabled={!layout} onSelect={() => arrange(undefined)}>
              <RotateCcw /> Reset to “{active.spec.displayName}”
            </ContextMenuItem>
          </>
        )}
        {(active || manage) && (
          <>
            {active && !locked && <ContextMenuSeparator />}
            {active && canEdit && form && (
              <ContextMenuItem onSelect={() => setEditing(true)}>
                <Pencil /> Edit profile…
              </ContextMenuItem>
            )}
            {active && canEdit && !form && (
              <ContextMenuItem asChild>
                <Link to={paths.object({ ...IDP_TYPES.profiles, name: active.metadata.name })}>
                  <Pencil /> Edit profile
                </Link>
              </ContextMenuItem>
            )}
            {manage && (
              <ContextMenuItem asChild>
                <Link to={manage}>
                  <Settings2 /> Manage profiles
                </Link>
              </ContextMenuItem>
            )}
            {/* Theirs alone, like the arrangement it keeps as it is. */}
            {active && (
              <ContextMenuItem onSelect={() => lock(!locked)}>
                {locked ? <LockOpen /> : <Lock />} {locked ? "Unlock sidebar" : "Lock sidebar"}
              </ContextMenuItem>
            )}
          </>
        )}
      </ContextMenuContent>
      {active && form && (
        <FormDialog
          form={form}
          edit={active}
          editRef={refOf(IDP_TYPES.profiles, active)}
          open={editing}
          onOpenChange={setEditing}
          // What they saved is the sidebar they meant: an arrangement of their own, of the Profile as it was, would hide it.
          onDone={() => arrange(undefined)}
        />
      )}
    </ContextMenu>
  )
}
