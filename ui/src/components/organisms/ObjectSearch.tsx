import { ListFilter } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router"
import { useResourceLists } from "@/api/hooks"
import { useFleetDiscovery, useViews } from "@/api/idpHooks"
import type { ClusterError, ClusterObject, ListQuery } from "@/api/types"
import { useScopeControls, useScope } from "@/app/scope"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { PartialErrorBanner } from "@/components/molecules/ErrorState"
import { CommandDialog, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command"
import { typesOf } from "@/lib/anyType"
import { onWindowKey } from "@/lib/frame"
import { splitNamespaces } from "@/lib/names"
import { matchObjects, MIN_QUERY, OBJECT_LIMIT } from "@/lib/objectSearch"
import { modHeld } from "@/lib/platform"
import { paths } from "@/lib/routing"
import { namespaceLabel } from "@/lib/scope"

/**
 * ⌘/: an object by its name, in the cluster and namespace the top bar says,
 * of the types whose View has a `search`. They are listed by their metadata
 * alone, once something is typed, and matched here. A type whose `search` is a
 * `link` is never listed: a row opens its list, filtered by what is typed.
 */
export function ObjectSearch({ open, onOpenChange, query, onQuery }: { open: boolean; onOpenChange: (o: boolean) => void; query: string; onQuery: (q: string) => void }) {
  const navigate = useNavigate()
  const { scope } = useScope()
  const { shown } = useScopeControls()
  const { views } = useViews()
  const discovery = useFleetDiscovery(shown.cluster)
  const q = query.trim()

  // Once asked for, kept while it is open: typing anew lists nothing again.
  const [wanted, setWanted] = useState(false)
  useEffect(() => setWanted((w) => open && (w || q.length >= MIN_QUERY)), [open, q])

  useEffect(
    () =>
      onWindowKey((e) => {
        // An editor's own ⌘/ comments a line out.
        if (e.key !== "/" || !modHeld(e) || e.altKey || e.repeat || e.defaultPrevented) return
        e.preventDefault()
        onOpenChange(!open)
      }),
    [open, onOpenChange],
  )

  const types = useMemo(
    () =>
      views
        .filter((v) => v.spec.search)
        .sort((a, b) => a.spec.search!.order - b.spec.search!.order)
        .flatMap((v) => typesOf(v.spec.target, discovery.data).map((type) => ({ type, view: v.spec })))
        // In a namespace, only what is in it: a cluster-scoped type has nothing there.
        .filter(({ type }) => type.namespaced || !shown.namespace),
    [views, discovery.data, shown.namespace],
  )
  const listed = types.filter((t) => !t.view.search!.link)
  const lists = useResourceLists(
    wanted
      ? listed.map(
          ({ type, view }): ListQuery => ({
            cluster: shown.cluster,
            group: type.group,
            version: type.version,
            resource: type.resource,
            namespace: shown.namespace || undefined,
            ...(view.labelSelector ? { labelSelector: view.labelSelector } : {}),
            metadataOnly: true,
          }),
        )
      : [],
  )

  // The list as the top bar says it: bare where that is the scope, which then applies.
  const toList = (t: { group: string; version: string; resource: string }) =>
    paths.list(
      { group: t.group, version: t.version, resource: t.resource, cluster: shown.cluster === scope.cluster ? undefined : shown.cluster },
      shown.namespace === scope.namespace ? undefined : shown.namespace,
      q,
    )

  const asked = wanted && q.length >= MIN_QUERY
  const loading = asked && (!discovery.data || lists.some((l) => l?.isPending))
  // All at once: cmdk selects what comes first, which Enter opens, and would stay on a row the rest came in above.
  const ready = asked && !loading
  // The types stay in their order, whatever matches best: what runs is found in one place, over a Namespace of its name.
  const groups = ready
    ? listed
        .map(({ type, view }, i) => ({ type, view, found: matchObjects((lists[i]?.data?.items ?? []) as ClusterObject[], q) }))
        .filter((g) => g.found.length)
    : []
  const links = ready ? types.filter((t) => t.view.search!.link) : []
  // A cluster that didn't answer says so once, whatever the types asked of it.
  const errors = [...new Map(lists.flatMap((l) => l?.data?.errors ?? []).map((e): [string, ClusterError] => [e.cluster, e])).values()]
  const failed = ready ? listed.flatMap(({ type }, i) => (lists[i]?.error ? [{ kind: type.kind, message: lists[i].error!.message }] : [])) : []

  const go = (to: string) => {
    onOpenChange(false)
    navigate(to)
  }
  const several = shown.cluster.includes("*")
  const where = (o: ClusterObject) => [several && o.$cluster, splitNamespaces(shown.namespace).length !== 1 && o.metadata.namespace].filter(Boolean).join(" / ")
  const place = `${several ? "all clusters" : shown.cluster}, ${namespaceLabel(shown.namespace, "all namespaces")}`

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search objects" description={`Objects by name, in ${place}`} shouldFilter={false} className="sm:max-w-2xl">
      <CommandInput placeholder="Search objects by name…" value={query} onValueChange={onQuery} />
      <p className="px-3 pt-2 text-xs text-muted-foreground">
        In <span className="font-mono text-foreground">{several ? "all clusters" : shown.cluster}</span>, <span className="font-mono text-foreground">{namespaceLabel(shown.namespace, "all namespaces")}</span>
      </p>
      <CommandList className="max-h-[calc(var(--screen-svh)*0.5)]">
        {groups.map(({ type, view, found }) => (
          <CommandGroup key={`${type.group}/${type.resource}`} heading={type.kind}>
            {found.slice(0, OBJECT_LIMIT).map((o) => {
              const to = paths.objectOf({ cluster: shown.cluster, group: type.group, version: type.version, resource: type.resource }, o)
              return (
                <CommandItem key={to} value={to} onSelect={() => go(to)}>
                  <DynamicIcon name={view.icon ?? iconForKind(type.kind, type.group)} />
                  <span className="max-w-2/3 shrink-0 truncate font-mono text-xs">{o.metadata.name}</span>
                  <CommandShortcut className="min-w-0 truncate pl-2 font-mono tracking-normal" title={where(o)}>
                    {where(o)}
                  </CommandShortcut>
                </CommandItem>
              )
            })}
            {found.length > OBJECT_LIMIT && (
              <CommandItem value={`all ${type.group}/${type.resource}`} onSelect={() => go(toList(type))} className="text-muted-foreground">
                <ListFilter /> {found.length} match: open the {type.kind} list
              </CommandItem>
            )}
          </CommandGroup>
        ))}
        {ready && !groups.length && <p className="px-3 py-4 text-center text-sm text-muted-foreground">No {listed.map((t) => t.type.kind).join(", ")} named like “{q}”.</p>}
        {loading && <p className="px-3 py-4 text-center text-sm text-muted-foreground">Searching…</p>}
        {!asked && <p className="px-3 py-4 text-center text-sm text-muted-foreground">{types.length ? `Finds a ${listed.map((t) => t.type.kind).join(", ")} by its name.` : "Nothing to search here."}</p>}
        {links.length > 0 && (
          <CommandGroup>
            {links.map(({ type, view }) => (
              <CommandItem key={`${type.group}/${type.resource}`} value={`list ${type.group}/${type.resource}`} onSelect={() => go(toList(type))}>
                <DynamicIcon name={view.icon ?? iconForKind(type.kind, type.group)} />
                <span className="min-w-0 truncate">
                  Search the {type.kind} list for “{q}”
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      {ready && failed.length > 0 && (
        <p role="alert" className="px-3 py-2 text-xs text-muted-foreground">
          Couldn't search {failed.map((f) => f.kind).join(", ")}: {failed[0].message}
        </p>
      )}
      {ready && <PartialErrorBanner errors={errors} className="m-1 w-auto" />}
    </CommandDialog>
  )
}
