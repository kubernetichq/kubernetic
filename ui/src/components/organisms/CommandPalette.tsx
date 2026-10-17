import { Compass, Plus } from "lucide-react"
import { useEffect, useMemo, useRef } from "react"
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

/** ⌘K: jump to any page, form, cluster, or resource type across the fleet. */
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
  const toTop = () => requestAnimationFrame(() => list.current?.scrollTo({ top: 0 }))

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search" description="Pages, forms, clusters and resource types">
      <CommandInput placeholder="Search pages, clusters, resource types…" onValueChange={toTop} />
      <CommandList ref={list}>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup heading="Pages">
          {pages.map((p) => (
            <CommandItem key={p.metadata.name} value={`page ${p.spec.title} ${p.metadata.name}`} onSelect={() => go(paths.page(p.metadata.name))}>
              <DynamicIcon name={p.spec.icon} /> {p.spec.title}
              <CommandShortcut>{sectionOf.get(p.metadata.name)}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Create">
          {forms.map((f) => (
            <CommandItem key={f.metadata.name} value={`create new ${f.spec.title}`} onSelect={() => go(paths.create(f.metadata.name))}>
              <Plus /> New {f.spec.title.toLowerCase()}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Clusters">
          {clusters.map((c) => (
            <CommandItem key={c.metadata.name} value={`cluster ${c.metadata.name} ${c.spec.displayName}`} onSelect={() => go(paths.explore(c.metadata.name))}>
              <Compass /> <span className="font-mono text-xs">{c.metadata.name}</span>
              <CommandShortcut>{c.spec.environment}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading={`Resource types (${scope.cluster === "*" ? "all clusters" : scope.cluster})`}>
          {(discovery.data ?? []).map((t) => (
            <CommandItem
              key={typeKey(t)}
              value={`type ${t.kind} ${t.resource} ${t.group} ${(t.shortNames ?? []).join(" ")}`}
              onSelect={() => go(paths.list({ cluster: scope.cluster, group: t.group, version: t.version, resource: t.resource }))}
            >
              <DynamicIcon name={iconForKind(t.kind, t.group)} /> {t.kind}
              <CommandShortcut className="font-mono">{typeKey(t)}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
