import {
  closestCenter, DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors,
  type Active, type CollisionDetection, type Modifier, type Over,
} from "@dnd-kit/core"
import { ArrowDown, ArrowUp, ExternalLink, EyeOff, Pencil, Plus, RotateCcw, Settings2 } from "lucide-react"
import { useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react"
import { Link, NavLink, useMatch } from "react-router"
import { useCan } from "@/api/hooks"
import { HUB_CLUSTER, IDP_GROUP } from "@/api/idp"
import { IDP_TYPES, useFormOf, useManageProfilesLink, useVisiblePages } from "@/api/idpHooks"
import { useProfileState } from "@/app/profile"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent,
  ContextMenuSubTrigger, ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton,
  useSidebar,
} from "@/components/ui/sidebar"
import { embedded } from "@/lib/frame"
import { isBuiltIn, refOf } from "@/lib/k8s"
import { navSections, type NavEntry } from "@/lib/profile"
import { paths } from "@/lib/routing"
import { hidePage, movePage } from "@/lib/sidebarLayout"
import { cn } from "@/lib/utils"
import { ResourceFormDialog } from "./ResourceFormDialog"

/**
 * Hovered, an entry says what its Page is for (its description); collapsed to
 * icons, its name first. `quiet` keeps that to itself (while one is dragged).
 */
export function NavItem({ to, tooltip, description, quiet, children }: { to: string; tooltip: string; description?: string; quiet?: boolean; children: ReactNode }) {
  const active = !!useMatch({ path: decodeURIComponent(to), end: false })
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

// The entry nearest the dragged one, wherever the pointer strays; a section with none stands for itself.
const collisions: CollisionDetection = (args) => {
  const entries = args.droppableContainers.filter((c) => c.data.current?.index !== undefined)
  const taken = new Set(entries.map((c) => c.data.current?.section))
  const empty = args.droppableContainers.filter((c) => c.data.current?.index === undefined && !taken.has(c.data.current?.section))
  return closestCenter({ ...args, droppableContainers: [...entries, ...empty] })
}

// Above an entry's middle the dragged one lands before it, below it after; an empty section takes it as its first.
function dropOf(active: Active, over: Over | null): Drop | null {
  const at = over?.data.current as Partial<Drop> | undefined
  const rect = active.rect.current.translated
  if (!over || at?.section === undefined || !rect) return null
  if (at.index === undefined) return { section: at.section, index: 0 }
  const after = rect.top + rect.height / 2 > over.rect.top + over.rect.height / 2
  return { section: at.section, index: at.index + (after ? 1 : 0) }
}

// dnd-kit keeps the click that ends a drag from React, so the link under it would load the page as a plain anchor.
const swallowClick = (e: MouseEvent) => e.preventDefault()

/** A line where the dragged Page would land, in the gap before or after an entry. */
function DropLine({ after }: { after?: boolean }) {
  return <span aria-hidden className={cn("pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary", after ? "-bottom-[3px]" : "-top-[3px]")} />
}

function PageEntry({
  section,
  index,
  entry,
  draggable,
  quiet,
  line,
  onContextMenu,
}: {
  section: string
  index: number
  entry: NavEntry
  draggable: boolean
  quiet: boolean
  line?: "before" | "after"
  onContextMenu: (e: ReactMouseEvent) => void
}) {
  const id = `entry:${section}\n${entry.page}`
  const drag = useDraggable({ id, data: { section, index, entry }, disabled: !draggable })
  const drop = useDroppable({ id, data: { section, index } })
  return (
    <SidebarMenuItem
      ref={(el) => {
        drag.setNodeRef(el)
        drop.setNodeRef(el)
      }}
      // It stays where it is until dropped: a copy follows the pointer, and a line says where it would land.
      className={cn(drag.isDragging && "opacity-40")}
      onContextMenu={onContextMenu}
      {...drag.listeners}
    >
      {line && <DropLine after={line === "after"} />}
      <NavItem to={paths.page(entry.page)} tooltip={entry.title} description={entry.description} quiet={quiet}>
        <DynamicIcon name={entry.icon} />
        <span>{entry.title}</span>
      </NavItem>
    </SidebarMenuItem>
  )
}

function Section({ title, empty, over, onContextMenu, children }: { title: string; empty: boolean; over: boolean; onContextMenu: (e: ReactMouseEvent) => void; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id: `section:${title}`, data: { section: title } })
  return (
    <SidebarGroup ref={setNodeRef} onContextMenu={onContextMenu}>
      <SidebarGroupLabel>{title}</SidebarGroupLabel>
      <SidebarMenu>
        {children}
        {empty && (
          <li className={cn("rounded-md border border-dashed px-2 py-1.5 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden", over && "border-primary text-sidebar-foreground")}>
            No pages: drag one here
          </li>
        )}
      </SidebarMenu>
    </SidebarGroup>
  )
}

/**
 * The sidebar's Pages, laid out by the active Profile, and the user's to
 * arrange: an entry is dragged within its section or to another, and a right
 * click anywhere hides one, adds those the sidebar doesn't show, and resets.
 * What they change is their own, remembered per browser (`lib/sidebarLayout`):
 * the Profile, which everyone it is for shares, is changed through its form,
 * which the menu opens for those allowed to.
 * `children` come after the Pages (the Explore section).
 */
export function SidebarNav({ children }: { children?: ReactNode }) {
  const { pages, isPending, loadingAccess } = useVisiblePages()
  const { active, layout, arrange, isPending: loadingProfiles } = useProfileState()
  const { isMobile } = useSidebar()
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const [dragged, setDragged] = useState<{ section: string; index: number; entry: NavEntry } | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const [target, setTarget] = useState<Target>({})
  const [editing, setEditing] = useState(false)
  // A dragged entry moves up and down only, and no further than the entries it can land among.
  const range = useRef<HTMLDivElement>(null)
  const withinSections = useMemo<Modifier>(
    () =>
      ({ transform, draggingNodeRect }) => {
        const rows = range.current?.querySelectorAll("li")
        if (!draggingNodeRect || !rows?.length) return { ...transform, x: 0 }
        // Half a row past the first and the last: above the one's middle it lands first, below the other's last.
        const top = rows[0].getBoundingClientRect().top - draggingNodeRect.height / 2
        const bottom = rows[rows.length - 1].getBoundingClientRect().bottom + draggingNodeRect.height / 2
        return { ...transform, x: 0, y: Math.min(Math.max(transform.y, top - draggingNodeRect.top), bottom - draggingNodeRect.bottom) }
      },
    [],
  )

  // A section the user emptied stays, to drag a Page back into; one with nothing they may see is left out, as ever.
  const sections = useMemo(() => {
    if (!layout) return navSections(active, pages)
    const own = new Set(navSections(active, pages).map((s) => s.title))
    return navSections(active, pages, layout, true).filter((s) => s.items.length || own.has(s.title))
  }, [active, pages, layout])
  const hidden = useMemo(() => {
    const shown = new Set(sections.flatMap((s) => s.items.map((it) => it.page)))
    return pages.filter((p) => !shown.has(p.metadata.name))
  }, [sections, pages])

  const manage = useManageProfilesLink()
  const form = useFormOf(active)
  // Changing a built-in saves a copy of it, which takes `create` (see `ResourceActions`).
  const canEdit = useCan(active && isBuiltIn(active) ? "create" : form ? "patch" : "update", active && { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "profiles", namespaced: false })

  const itemsOf = (section: string | undefined) => sections.find((s) => s.title === section)?.items ?? []
  const move = (page: string, from: string | undefined, section: string, index: number) => active && arrange(movePage(active, layout, page, from, { section, before: itemsOf(section)[index]?.page }))
  // Dropped where it already is (before itself, or before the next one), nothing would move: no line says so.
  const moves = (d: Drop | null) => !!d && !!dragged && !(d.section === dragged.section && (d.index === dragged.index || d.index === dragged.index + 1))
  const lineOf = (section: string, index: number, count: number) => {
    if (!drop || !moves(drop) || drop.section !== section) return undefined
    if (drop.index === index) return "before"
    return index === count - 1 && drop.index === count ? "after" : undefined
  }
  const endDrag = () => {
    setDragged(null)
    setDrop(null)
    setTimeout(() => document.removeEventListener("click", swallowClick, true), 50)
  }
  // A Page the sidebar doesn't show goes after the entry clicked, else last in the section clicked, else in the last section.
  const addTo = target.section ?? sections.at(-1)?.title
  const count = itemsOf(target.section).length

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
            collisionDetection={collisions}
            modifiers={[withinSections]}
            // Near an edge the sidebar scrolls, never the page behind it.
            autoScroll={{ canScroll: (el) => el.matches("[data-sidebar=content]") }}
            onDragStart={({ active: a }) => {
              setDragged(a.data.current as { section: string; index: number; entry: NavEntry })
              document.addEventListener("click", swallowClick, true)
            }}
            onDragMove={({ active: a, over }) => {
              const next = dropOf(a, over)
              setDrop((d) => (d?.section === next?.section && d?.index === next?.index ? d : next))
            }}
            onDragEnd={({ active: a, over }) => {
              const to = dropOf(a, over)
              const from = a.data.current as { section: string; entry: NavEntry }
              if (to && moves(to)) move(from.entry.page, from.section, to.section, to.index)
              endDrag()
            }}
            onDragCancel={endDrag}
          >
            <div ref={range}>
              {sections.map((section) => (
                <Section
                  key={section.title}
                  title={section.title}
                  empty={!section.items.length}
                  over={drop?.section === section.title}
                  onContextMenu={() => setTarget((t) => (t.entry ? t : { section: section.title }))}
                >
                  {section.items.map((it, i) => (
                    <PageEntry
                      key={it.page}
                      section={section.title}
                      index={i}
                      entry={it}
                      // A Profile's sections are arranged; the Pages of a user with none are only listed.
                      draggable={!!active && !isMobile}
                      quiet={!!dragged}
                      line={lineOf(section.title, i, section.items.length)}
                      onContextMenu={() => setTarget({ section: section.title, index: i, entry: it })}
                    />
                  ))}
                </Section>
              ))}
            </div>
            {/* In a box on another page (which may be zoomed) the copy would be off the pointer: the line alone says it. */}
            {!embedded() && (
              <DragOverlay dropAnimation={null} className="pointer-events-none">
                {dragged && (
                  <div className="flex w-fit max-w-56 items-center gap-2 rounded-md bg-sidebar-accent px-2 py-1.5 text-sm font-medium text-sidebar-accent-foreground shadow-lg ring-1 ring-sidebar-border [&_svg]:size-4 [&_svg]:shrink-0">
                    <DynamicIcon name={dragged.entry.icon} />
                    <span className="truncate">{dragged.entry.title}</span>
                  </div>
                )}
              </DragOverlay>
            )}
          </DndContext>
          {children}
        </SidebarContent>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        {target.entry && target.section !== undefined && target.index !== undefined && (active || !embedded()) && (
          <>
            {/* The link's own menu gave way to this one. In a box on another page the URL isn't the app's. */}
            {!embedded() && (
              <ContextMenuItem asChild>
                <Link to={paths.page(target.entry.page)} target="_blank" rel="noreferrer">
                  <ExternalLink /> Open in new tab
                </Link>
              </ContextMenuItem>
            )}
            {active && (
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
        {active && (
          <>
            <ContextMenuSub>
              <ContextMenuSubTrigger disabled={!hidden.length || addTo === undefined}>
                <Plus /> Add page
              </ContextMenuSubTrigger>
              <ContextMenuSubContent className="w-56">
                {hidden.map((p) => (
                  <ContextMenuItem key={p.metadata.name} onSelect={() => move(p.metadata.name, undefined, addTo!, target.index === undefined ? Infinity : target.index + 1)}>
                    <DynamicIcon name={p.spec.icon} /> <span className="truncate">{p.spec.title}</span>
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem disabled={!layout} onSelect={() => arrange(undefined)}>
              <RotateCcw /> Reset to “{active.spec.displayName}”
            </ContextMenuItem>
          </>
        )}
        {(canEdit || manage) && (
          <>
            {active && <ContextMenuSeparator />}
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
          </>
        )}
      </ContextMenuContent>
      {active && form && (
        <ResourceFormDialog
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
