import { defaultFilter } from "cmdk"
import { Compass, Plus } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useNavigate } from "react-router"
import { useDiscovery } from "@/api/hooks"
import { useClusters, useForms, useVisiblePages } from "@/api/idpHooks"
import { DEFAULT_CLUSTER } from "@/api/idp"
import { useProfileState } from "@/app/profile"
import { useScope } from "@/app/scope"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command"
import { typeKey } from "@/lib/k8s"
import { navSections } from "@/lib/profile"
import { paths } from "@/lib/routing"
import { onWindowKey } from "@/lib/frame"
import { cn } from "@/lib/utils"

/** One result: what it shows, the names it is found by, and where it goes. */
interface Entry {
  /** Unique among entries (cmdk selects items by value): where it goes, then its names. */
  value: string
  /** What it is called: the search being it ranks it first. */
  label: string
  /** Its other names (a type's resource and short names): the search being one ranks it next. */
  names: string[]
  /** Found by these too, never ranked by them: its group's word ("page", "type"). */
  keywords: string[]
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
 * The group with the best match comes first: cmdk ranks items within a group
 * but never moves the groups (it looks one up by its React id, while its
 * `data-value` is its heading), so the palette orders them itself, by the same
 * `rank` cmdk orders their items by.
 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate()
  const { pages } = useVisiblePages()
  const { active, layout } = useProfileState()
  // Each page's section in the sidebar the user sees; pages it leaves out show none.
  const sectionOf = useMemo(() => new Map(navSections(active, pages, layout).flatMap((s) => s.items.map((it) => [it.page, s.title] as const))), [active, pages, layout])
  const { forms } = useForms()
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
            names: [p.metadata.name],
            keywords: ["page"],
            icon: <DynamicIcon name={p.spec.icon} />,
            detail: sectionOf.get(p.metadata.name),
            to: paths.page(p.metadata.name),
          }),
        ),
      },
      {
        heading: "Create",
        entries: forms.map((f) =>
          entry({
            label: `New ${f.spec.title.toLowerCase()}`,
            names: [f.metadata.name, f.spec.title],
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
        heading: `Resource types (${scope.cluster === "*" ? "all clusters" : scope.cluster})`,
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
    [pages, forms, clusters, discovery.data, sectionOf, scope.cluster],
  )

  const byValue = useMemo(() => new Map(groups.flatMap((g) => g.entries.map((e) => [e.value, e] as const))), [groups])
  const filter = useCallback((value: string, search: string, keywords?: string[]) => rank(byValue.get(value), value, search, keywords), [byValue])

  // The search, to put the group with the best match first; a new open starts empty.
  const [search, setSearch] = useState("")
  useEffect(() => {
    if (!open) setSearch("")
  }, [open])
  const ordered = useMemo(() => {
    if (!search.trim()) return groups
    const best = new Map(groups.map((g) => [g, Math.max(0, ...g.entries.map((e) => rank(e, e.value, search, e.keywords)))]))
    return [...groups].sort((a, b) => best.get(b)! - best.get(a)!)
  }, [groups, search])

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
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Pages, forms, clusters and resource types" filter={filter}>
      <CommandInput placeholder="Search pages, clusters, resource types…" value={search} onValueChange={onSearch} />
      <CommandList ref={list}>
        <CommandEmpty>No results.</CommandEmpty>
        {ordered.map((g) => (
          <CommandGroup key={g.heading} heading={g.heading}>
            {g.entries.map((e) => (
              <CommandItem key={e.value} value={e.value} keywords={e.keywords} onSelect={() => go(e.to)}>
                {e.icon} <span className={cn(e.mono === "label" && "font-mono text-xs")}>{e.label}</span>
                {e.detail && <CommandShortcut className={cn(e.mono === "detail" && "font-mono")}>{e.detail}</CommandShortcut>}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  )
}

/** An entry, its empty names dropped and its value made unique by where it goes. */
function entry(e: Omit<Entry, "value">): Entry {
  const names = e.names.filter(Boolean)
  return { ...e, names, value: `${e.to} ${[e.label, ...names].join(" ")}`.trim() }
}

/**
 * How well an entry matches: cmdk's fuzzy score (0–1) of its names, lifted when
 * the search is its name, one of its other names, or begins one, so "pods" finds
 * the Pod type before PodMetrics (whose resource is pods too) and before pages
 * that merely hold a p, an o, a d and an s in that order.
 */
function rank(e: Entry | undefined, value: string, search: string, keywords?: string[]): number {
  const fuzzy = defaultFilter(e ? [e.label, ...e.names].join(" ") : value, search, keywords)
  if (!e || fuzzy === 0) return fuzzy
  const s = search.trim().toLowerCase()
  const label = e.label.toLowerCase()
  if (label === s) return 5 + fuzzy
  // A kind's plural ("pods" for Pod) is as good as its name.
  if (`${label}s` === s || `${label}es` === s) return 4 + fuzzy
  if (e.names.some((n) => n.toLowerCase() === s)) return 3 + fuzzy
  if (label.startsWith(s)) return 2 + fuzzy
  if (label.split(/\s+/).some((w) => w.startsWith(s))) return 1 + fuzzy
  return fuzzy
}
