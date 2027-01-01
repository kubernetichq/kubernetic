import { Compass, Plus } from "lucide-react"
import { useEffect, useMemo, useRef, type ReactNode } from "react"
import { useNavigate } from "react-router"
import { useClusters, useAvailableForms, useFleetDiscovery, useVisiblePages } from "@/api/idpHooks"
import { useScope } from "@/app/scope"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { SearchFooter } from "@/components/molecules/SearchFooter"
import { CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut, DIALOG_LIST } from "@/components/ui/command"
import { oncePerType } from "@/lib/anyType"
import { typeKey } from "@/lib/k8s"
import { paths } from "@/lib/routing"
import { rankAll, type Searchable } from "@/lib/searchMatch"
import { onWindowKey } from "@/lib/frame"
import { cn } from "@/lib/utils"

/** One result: what it shows, the names it is found by, and where it goes. */
interface Entry extends Searchable {
  /** Unique among entries (cmdk selects items by value): where it goes, then its label. */
  value: string
  icon: ReactNode
  /** What tells it apart, on its right: a page's category, a type's group. */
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
 * objects, ⌘/ (`onObjects`); what is typed (`query`) is the same in both.
 */
export function CommandPalette({ open, onOpenChange, query, onQuery, onObjects }: { open: boolean; onOpenChange: (o: boolean) => void; query: string; onQuery: (q: string) => void; onObjects: () => void }) {
  const navigate = useNavigate()
  const { pages } = useVisiblePages()
  const { forms, isPending: formsPending } = useAvailableForms()
  const { clusters } = useClusters()
  // The types of every cluster in the scope, where each opens; asked for once it opens, not at every start.
  const { scope } = useScope()
  const discovery = useFleetDiscovery(scope.cluster, undefined, { enabled: open })

  const groups = useMemo<Group[]>(
    () => [
      {
        heading: "Pages",
        entries: pages.map((p) =>
          entry({
            label: p.spec.title,
            names: [p.metadata.name, ...(p.spec.keywords ?? [])],
            icon: <DynamicIcon name={p.spec.icon} />,
            category: p.spec.category,
            detail: p.spec.category,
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
            icon: <Compass />,
            detail: c.spec.environment,
            mono: "label",
            to: paths.explore(c.metadata.name),
          }),
        ),
      },
      {
        heading: "Resources",
        entries: oncePerType(discovery.data ?? []).map((t) =>
          entry({
            label: t.kind,
            names: [t.resource, ...(t.shortNames ?? []), t.group],
            icon: <DynamicIcon name={iconForKind(t.kind, t.group)} />,
            detail: typeKey(t),
            mono: "detail",
            to: paths.list({ cluster: scope.cluster, group: t.group, version: t.version, resource: t.resource }),
          }),
        ),
      },
    ],
    [pages, forms, formsPending, clusters, discovery.data, scope.cluster],
  )

  // The palette matches, not cmdk: it ranks items within a group but never moves
  // the groups (it looks one up by its React id, while its `data-value` is its
  // heading), shows every match, and counts letters picked across a name.
  const shown = useMemo(() => rankAll(groups, query), [groups, query])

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
    onQuery(v)
    requestAnimationFrame(() => list.current?.scrollTo({ top: 0 }))
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Pages, forms, clusters and resource types" shouldFilter={false} className="sm:max-w-2xl">
      <CommandInput
        placeholder="Search pages, clusters, resource types…"
        value={query}
        onValueChange={onSearch}
      />
      <CommandList ref={list} className={DIALOG_LIST}>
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
      </CommandList>
      <SearchFooter other="Search objects" letter="/" onOther={onObjects} />
    </CommandDialog>
  )
}

/** An entry, its empty names dropped and its value (cmdk selects by it) made unique by where it goes. */
function entry(e: Omit<Entry, "value">): Entry {
  const names = e.names.filter(Boolean)
  return { ...e, names, value: `${e.to} ${e.label}` }
}
