import { useMemo } from "react"
import { useDiscovery, useResourceLists } from "@/api/hooks"
import type { Column, TreeChildType, TreeWidget as TreeWidgetSpec } from "@/api/idp"
import type { ClusterObject, ListQuery, ResourceType } from "@/api/types"
import { iconForKind } from "@/components/atoms/DynamicIcon"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ResourceGraph, type GraphBadge, type GraphNode } from "@/components/molecules/ResourceGraph"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { displayStatus, parseApiVersion } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { paths } from "@/lib/routing"
import { intentOf } from "@/lib/status"
import { columnText } from "../CellValue"
import { useDetailsPanel } from "../detailsPanel"
import { useBound } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

/** What a controller typically creates beneath the objects it is given. */
export const DEFAULT_TREE_CHILDREN: TreeChildType[] = [
  { group: "apps", version: "v1", resource: "replicasets" },
  { group: "", version: "v1", resource: "pods" },
  { group: "batch", version: "v1", resource: "jobs" },
  { group: "discovery.k8s.io", version: "v1", resource: "endpointslices" },
]

/** An entry in the root's resource list, e.g. Argo CD's `status.resources[]`. */
interface ResourceEntry {
  group?: string
  version?: string
  kind: string
  namespace?: string
  name: string
  [key: string]: unknown
}

const ownerKey = (kind: string, namespace: string | undefined, name: string) => `${kind}|${namespace ?? ""}|${name}`

function badgesOf(columns: Column[] | undefined, obj: unknown): GraphBadge[] {
  return (columns ?? []).flatMap((c) => {
    const value = columnText(c, obj)
    if (!value) return []
    return [{ label: c.header, value, intent: c.format === "status" ? intentOf(value, c.intents) : undefined }]
  })
}

const byKindThenName = (a: GraphNode, b: GraphNode) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)

/** Shows what an object manages as a graph: see `TreeWidget` in `api/idp.ts`. */
export function TreeWidget({ widget }: { widget: TreeWidgetSpec }) {
  const { value, missing } = useBound(widget.source)
  const source = !missing.length && value && typeof value === "object" ? (value as ClusterObject) : undefined
  return (
    <WidgetFrame title={widget.title} description={widget.description}>
      {missing.length ? (
        <WaitingForInput missing={missing} />
      ) : source ? (
        <ResourceTree widget={widget} source={source} />
      ) : (
        <EmptyState icon="waypoints" title="Nothing to show" description={widget.emptyText ?? "The source object is empty."} />
      )}
    </WidgetFrame>
  )
}

function ResourceTree({ widget, source }: { widget: TreeWidgetSpec; source: ClusterObject }) {
  const panel = useDetailsPanel()
  const cluster = widget.cluster ? String(getPath(source, widget.cluster) ?? "") : source.$cluster
  const hidden = useMemo(() => new Set(widget.hideKinds ?? []), [widget.hideKinds])
  const listed = getPath(source, widget.resources)
  const entries = useMemo(
    () => (Array.isArray(listed) ? (listed as ResourceEntry[]) : []).filter((e) => e?.kind && e.name && !hidden.has(e.kind)),
    [listed, hidden],
  )

  // Children are found by listing the child types, as the user, in each namespace the resources live in.
  const childTypes = widget.children ?? DEFAULT_TREE_CHILDREN
  const queries = useMemo<ListQuery[]>(() => {
    if (!cluster) return []
    const namespaces = [...new Set(entries.map((e) => e.namespace).filter((n): n is string => !!n))]
    return namespaces.flatMap((namespace) => childTypes.map((t) => ({ cluster, namespace, ...t })))
  }, [cluster, entries, childTypes])
  const lists = useResourceLists(queries)
  const discovery = useDiscovery(cluster || undefined)
  const rootDiscovery = useDiscovery(source.$cluster)

  // An unreachable cluster fails every list the same way; say it once.
  const failures = [...new Set(lists.flatMap((l) => [...(l.error ? [(l.error as Error).message] : []), ...(l.data?.errors ?? []).map((e) => e.message)]))]

  const typeOf = (types: ResourceType[] | undefined, group: string, kind: string) => types?.find((t) => t.group === group && t.kind === kind)

  const { root, rows } = useMemo(() => {
    const rows = new Map<string, { row: ClusterObject; type: ResourceType }>()
    const owned = new Map<string, ClusterObject[]>()
    for (const l of lists) {
      for (const obj of l.data?.items ?? []) {
        if (hidden.has(obj.kind)) continue
        for (const o of obj.metadata.ownerReferences ?? []) {
          const k = ownerKey(o.kind, obj.metadata.namespace, o.name)
          owned.set(k, [...(owned.get(k) ?? []), obj])
        }
      }
    }

    const node = (group: string, version: string | undefined, kind: string, namespace: string | undefined, name: string, clusterName: string, types: ResourceType[] | undefined, badges: GraphBadge[], live?: ClusterObject): GraphNode => {
      const id = `${clusterName}/${group}/${kind}/${namespace ?? ""}/${name}`
      const t = typeOf(types, group, kind)
      const ref = t && { cluster: clusterName, group, version: version ?? t.version, resource: t.resource, namespace, name }
      if (t) {
        const row = live ?? ({ apiVersion: group ? `${group}/${ref!.version}` : ref!.version, kind, metadata: { name, namespace }, $cluster: clusterName } as ClusterObject)
        rows.set(id, { row, type: { ...t, version: ref!.version } })
      }
      return { id, kind, name, icon: iconForKind(kind), badges, href: ref ? paths.object(ref) : undefined }
    }

    // Owner references can loop in broken clusters; each object appears once.
    const seen = new Set<string>()
    const childrenOf = (kind: string, namespace: string | undefined, name: string): GraphNode[] =>
      (owned.get(ownerKey(kind, namespace, name)) ?? [])
        .filter((o) => !seen.has(o.metadata.uid ?? `${o.kind}/${o.metadata.name}`) && seen.add(o.metadata.uid ?? `${o.kind}/${o.metadata.name}`))
        .map((o) => {
          const { group, version } = parseApiVersion(o.apiVersion)
          const status = displayStatus(o)
          // A ReplicaSet left scaled down by a rollout is history, not a problem.
          const intent = intentOf(status, o.kind === "ReplicaSet" ? { ScaledDown: "neutral" } : undefined)
          const n = node(group, version, o.kind, o.metadata.namespace, o.metadata.name, cluster, discovery.data, status ? [{ label: "Status", value: status, intent }] : [], o)
          return { ...n, children: childrenOf(o.kind, o.metadata.namespace, o.metadata.name).sort(byKindThenName) }
        })

    const managed = entries
      .map((e) => {
        const n = node(e.group ?? "", e.version, e.kind, e.namespace, e.name, cluster, discovery.data, badgesOf(widget.badges, e))
        return { ...n, children: childrenOf(e.kind, e.namespace, e.name).sort(byKindThenName) }
      })
      .sort(byKindThenName)

    const { group, version } = parseApiVersion(source.apiVersion)
    const top = node(group, version, source.kind, source.metadata.namespace, source.metadata.name, source.$cluster, rootDiscovery.data, badgesOf(widget.rootBadges, source), source)
    return { root: { ...top, children: managed }, rows }
    // `lists` changes identity every render; its data only when a list refetches with changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists.map((l) => l.dataUpdatedAt).join(), entries, hidden, cluster, discovery.data, rootDiscovery.data, source, widget.badges, widget.rootBadges])

  const opened = panel.isOpen && panel.opened?.source === widget.id ? panel.opened.row : undefined
  const selectedId = opened && [...rows].find(([, { row }]) => row.$cluster === opened.$cluster && row.kind === opened.kind && row.metadata.namespace === opened.metadata.namespace && row.metadata.name === opened.metadata.name)?.[0]
  // Inside the details panel there is no panel left to open into: nodes link to the object's page instead.
  const onOpen = panel.enabled
    ? (n: GraphNode) => {
        const r = rows.get(n.id)
        if (r) panel.open({ source: widget.id, type: { group: r.type.group, version: r.type.version, resource: r.type.resource }, row: r.row })
      }
    : undefined

  return (
    <div className="flex flex-col gap-3">
      {failures.length > 0 && (
        <Alert>
          <AlertDescription className="text-xs">
            Showing the listed resources only; their children could not be read from <span className="font-mono">{cluster}</span>:
            <ul className="mt-1 list-disc pl-4 font-mono">
              {failures.slice(0, 3).map((f) => (
                <li key={f} className="break-words">{f}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {lists.some((l) => l.isPending) && <p className="text-xs text-muted-foreground">Looking up what the resources own in {cluster}…</p>}
      <ResourceGraph root={root} selectedId={selectedId} onOpen={onOpen} className="max-h-[640px]" />
      {!entries.length && <p className="text-xs text-muted-foreground">{widget.emptyText ?? `${source.kind} ${source.metadata.name} lists no resources.`}</p>}
    </div>
  )
}
