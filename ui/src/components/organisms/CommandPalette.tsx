import { Boxes, Compass, Plus } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useNavigate } from "react-router"
import { useDiscovery } from "@/api/hooks"
import { useClusters, useAvailableForms, useVisiblePages } from "@/api/idpHooks"
import { DEFAULT_CLUSTER } from "@/api/idp"
import { useProfileState } from "@/app/profile"
import { useScope } from "@/app/scope"
import { Kbd } from "@/components/atoms/Kbd"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command"
import { typeKey } from "@/lib/k8s"
import { navSections } from "@/lib/profile"
import { paths } from "@/lib/routing"
import { rankAll, type Searchable } from "@/lib/searchMatch"
import { onWindowKey } from "@/lib/frame"
import { MOD, modHeld } from "@/lib/platform"
import { cn } from "@/lib/utils"

/** One result: what it shows, the names it is found by, and where it goes. */
interface Entry extends Searchable {
  /** Unique among entries (cmdk selects items by value): where it goes, then its label. */
  value: string
  icon: ReactNode
  /** What tells it apart, on its right: a page's section, a type's group. */
  detail?: string
  mono?: "label" | "detail"
  to: string
}

interface Group {
  heading: string
  entries: Entry[]
}

/**
 * ⌘K: jump to any page, form, cluster, or resource type across the fleet.
 * Searching, each group shows its best ten matches, the group with the best
 * match first (`rankAll`). The bar at its foot leads to the search of
 * objects, ⌘/ (`onObjects`), which takes along what is typed.
 */
export function CommandPalette({ open, onOpenChange, onObjects }: { open: boolean; onOpenChange: (o: boolean) => void; onObjects?: (search: string) => void }) {
  const navigate = useNavigate()
  const { pages } = useVisiblePages()
  const { active, layout } = useProfileState()
  // Each page's section in the sidebar the user sees; pages it leaves out show none.
  const sectionOf = useMemo(() => new Map(navSections(active, pages, layout).flatMap((s) => s.items.map((it) => [it.page, s.title] as const))), [active, pages, layout])
  const { forms, isPending: formsPending } = useAvailableForms()
  const { clusters } = useClusters()
  // Types open in the scope's cluster, listed from it when it is one.
  const { scope } = useScope()
  const discovery = useDiscovery(scope.cluster === "*" ? DEFAULT_CLUSTER : scope.cluster)

  const groups = useMemo<Group[]>(
    () => [
      {
        heading: "Pages",
        entries: pages.map((p) =>
          entry({
            label: p.spec.title,
            names: [p.metadata.name, ...(p.spec.keywords ?? [])],
            keywords: ["page"],
            icon: <DynamicIcon name={p.spec.icon} />,
            detail: sectionOf.get(p.metadata.name),
            to: paths.page(p.metadata.name),
          }),
        ),
      },
      {
        heading: "Create",
        entries: (formsPending ? [] : forms).map((f) =>
          entry({
            label: `New ${f.spec.title}`,
            names: [f.metadata.name, f.spec.title, ...(f.spec.keywords ?? [])],
            keywords: ["create"],
            icon: <Plus />,
            to: paths.create(f.metadata.name),
          }),
        ),
      },
      {
        heading: "Clusters",
        entries: clusters.map((c) =>
          entry({
            label: c.metadata.name,
            names: [c.spec.displayName ?? ""],
            keywords: ["cluster"],
            icon: <Compass />,
            detail: c.spec.environment,
            mono: "label",
            to: paths.explore(c.metadata.name),
          }),
        ),
      },
      {
        heading: "Resources",
        entries: (discovery.data ?? []).map((t) =>
          entry({
            label: t.kind,
            names: [t.resource, ...(t.shortNames ?? []), t.group],
            keywords: ["type"],
            icon: <DynamicIcon name={iconForKind(t.kind, t.group)} />,
            detail: typeKey(t),
            mono: "detail",
            to: paths.list({ cluster: scope.cluster, group: t.group, version: t.version, resource: t.resource }),
          }),
        ),
      },
    ],
    [pages, forms, formsPending, clusters, discovery.data, sectionOf, scope.cluster],
  )

  // The palette matches, not cmdk: it ranks items within a group but never moves
  // the groups (it looks one up by its React id, while its `data-value` is its
  // heading), shows every match, and counts letters picked across a name.
  const [search, setSearch] = useState("")
  useEffect(() => {
    if (!open) setSearch("")
  }, [open])
  const shown = useMemo(() => rankAll(groups, search), [groups, search])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    return onWindowKey(onKey)
  }, [open, onOpenChange])

  const go = (to: string) => {
    onOpenChange(false)
    navigate(to)
  }

  // A new search starts at the top: cmdk selects the first result but leaves the list
  // scrolled where arrowing down took it, out of sight of it.
  const list = useRef<HTMLDivElement>(null)
  const onSearch = (v: string) => {
    setSearch(v)
    requestAnimationFrame(() => list.current?.scrollTo({ top: 0 }))
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Pages, forms, clusters and resource types" shouldFilter={false} className="sm:max-w-2xl">
      <CommandInput
        placeholder="Search pages, clusters, resource types…"
        value={search}
        onValueChange={onSearch}
        onKeyDown={(e) => {
          // ⌘/ from here takes along what is typed, as the foot's button does.
          if (!onObjects || e.key !== "/" || !modHeld(e)) return
          e.preventDefault()
          onObjects(search)
        }}
      />
      <CommandList ref={list} className="max-h-[calc(var(--screen-svh)*0.6)]">
        {!shown.length && <p className="py-6 text-center text-sm">No results.</p>}
        {shown.map((g) => (
          <CommandGroup key={g.heading} heading={g.heading}>
            {g.entries.map((e) => (
              <CommandItem key={e.value} value={e.value} onSelect={() => go(e.to)}>
                {/* Both stay in the row: the label whole up to half of it, its detail in what is left. */}
                {e.icon} <span className={cn("max-w-1/2 shrink-0 truncate", e.mono === "label" && "font-mono text-xs")}>{e.label}</span>
                {e.detail && (
                  <CommandShortcut className={cn("min-w-0 truncate pl-2 tracking-normal", e.mono === "detail" && "font-mono")} title={e.detail}>
                    {e.detail}
                  </CommandShortcut>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {/* Nothing to go to: Enter looks among the objects instead. */}
        {onObjects && !shown.length && (
          <CommandGroup>
            <CommandItem value="search objects" onSelect={() => onObjects(search)}>
              <Boxes /> <span className="min-w-0 truncate">Search objects for “{search.trim()}”</span>
            </CommandItem>
          </CommandGroup>
        )}
      </CommandList>
      {/* What the keys do, in view however long the list is. */}
      <div className="-mx-1 mt-1 -mb-1 flex items-center gap-4 border-t px-3 py-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd> Open
        </span>
        {onObjects && (
          <button
            type="button"
            tabIndex={0}
            className="flex items-center gap-1.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            onClick={() => onObjects(search)}
            // Its own Enter, not the selected result's.
            onKeyDown={(e) => e.key === "Enter" && e.stopPropagation()}
          >
            Search objects
            <span className="flex gap-1">
              <Kbd>{MOD}</Kbd>
              <Kbd>/</Kbd>
            </span>
          </button>
        )}
      </div>
    </CommandDialog>
  )
}

/** An entry, its empty names dropped and its value (cmdk selects by it) made unique by where it goes. */
function entry(e: Omit<Entry, "value">): Entry {
  const names = e.names.filter(Boolean)
  return { ...e, names, value: `${e.to} ${e.label}` }
}
