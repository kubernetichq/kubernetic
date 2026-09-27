import { useMemo } from "react"
import { useDiscovery, useResourceLists } from "@/api/hooks"
import type { Column, TreeChildType, TreeWidget as TreeWidgetSpec } from "@/api/idp"
import type { ClusterObject, ListQuery, ResourceType } from "@/api/types"
import { iconForKind } from "@/components/atoms/DynamicIcon"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ResourceGraph, type GraphBadge, type GraphNode } from "@/components/molecules/ResourceGraph"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { useFillHeight } from "@/hooks/use-fill-height"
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

/** An entry in the root's resource list, once parsed. */
interface ResourceEntry {
  group?: string
  version?: string
  kind: string
  namespace?: string
  name: string
  [key: string]: unknown
}

const ownerKey = (kind: string, namespace: string | undefined, name: string) => `${kind}|${namespace ?? ""}|${name}`

/** Reads the root's resource list in either format (see `TreeWidget.entries`). */
function parseEntries(listed: unknown, format: TreeWidgetSpec["entries"]): ResourceEntry[] {
  if (!Array.isArray(listed)) return []
  if (format !== "flux") {
    // Object references (`{apiVersion, kind, name}`, as in Crossplane's `resourceRefs`) name the group and version together.
    return (listed as (ResourceEntry & { apiVersion?: string })[])
      .filter((e) => e?.kind && e.name)
      .map((e) => (e.group === undefined && typeof e.apiVersion === "string" ? { ...e, ...parseApiVersion(e.apiVersion) } : e))
  }
  // Flux: `<namespace>_<name>_<group>_<Kind>`; none of those may contain `_`, and cluster-scoped objects have no namespace.
  return (listed as { id?: unknown; v?: string }[]).flatMap((e) => {
    const parts = typeof e?.id === "string" ? e.id.split("_") : []
    if (parts.length !== 4 || !parts[1] || !parts[3]) return []
    const [namespace, name, group, kind] = parts
    return [{ ...e, namespace: namespace || undefined, name, group, kind, version: e.v }]
  })
}

/** A live object's status word. A ReplicaSet left scaled down by a rollout is history, not a problem. */
function liveBadge(o: ClusterObject): GraphBadge[] {
  const status = displayStatus(o)
  return status ? [{ label: "Status", value: status, intent: intentOf(status, o.kind === "ReplicaSet" ? { ScaledDown: "neutral" } : undefined) }] : []
}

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
  if (source && !missing.length) return <ResourceTree widget={widget} source={source} />
  return (
    <WidgetFrame title={widget.title} description={widget.description}>
      {missing.length ? (
        <WaitingForInput missing={missing} />
      ) : (
        <EmptyState icon="waypoints" title="Nothing to show" description={widget.emptyText ?? "The source object is empty."} />
      )}
    </WidgetFrame>
  )
}

function ResourceTree({ widget, source }: { widget: TreeWidgetSpec; source: ClusterObject }) {
  const panel = useDetailsPanel()
  // Down to the bottom of the screen, less the card's padding and border and the page's.
  const [graphRef, toBottom] = useFillHeight<HTMLDivElement>({ gap: 44 })
  const cluster = widget.cluster ? String(getPath(source, widget.cluster) ?? "") : source.$cluster
  const hidden = useMemo(() => new Set(widget.hideKinds ?? []), [widget.hideKinds])
  const listed = getPath(source, widget.resources)
  const discovery = useDiscovery(cluster || undefined)
  // A reference without a namespace to a namespaced type means the source's own namespace.
  const entries = useMemo(
    () =>
      parseEntries(listed, widget.entries)
        .filter((e) => !hidden.has(e.kind))
        .map((e) => (e.namespace || !discovery.data?.find((t) => t.group === (e.group ?? "") && t.kind === e.kind)?.namespaced ? e : { ...e, namespace: source.metadata.namespace })),
    [listed, widget.entries, hidden, discovery.data, source.metadata.namespace],
  )
  const rootDiscovery = useDiscovery(source.$cluster)

  // Everything is found by listing, as the user: the child types in each namespace the resources
  // live in (to follow ownerReferences), and with `liveStatus` the resources' own types.
  const childTypes = widget.children ?? DEFAULT_TREE_CHILDREN
  const queries = useMemo<ListQuery[]>(() => {
    if (!cluster) return []
    const namespaces = [...new Set(entries.map((e) => e.namespace).filter((n): n is string => !!n))]
    const children = namespaces.flatMap((namespace) => childTypes.map((t) => ({ cluster, namespace, ...t })))
    const own = widget.liveStatus
      ? entries.flatMap((e) => {
          const t = discovery.data?.find((x) => x.group === (e.group ?? "") && x.kind === e.kind)
          return t ? [{ cluster, group: t.group, version: t.version, resource: t.resource, ...(t.namespaced && e.namespace ? { namespace: e.namespace } : {}) }] : []
        })
      : []
    const unique = new Map([...children, ...own].map((q) => [JSON.stringify([q.group, q.resource, q.namespace ?? ""]), q]))
    return [...unique.values()]
  }, [cluster, entries, childTypes, widget.liveStatus, discovery.data])
  const lists = useResourceLists(queries)

  // An unreachable cluster fails every list the same way; say it once.
  const failures = [...new Set(lists.flatMap((l) => [...(l.error ? [(l.error as Error).message] : []), ...(l.data?.errors ?? []).map((e) => e.message)]))]

  const typeOf = (types: ResourceType[] | undefined, group: string, kind: string) => types?.find((t) => t.group === group && t.kind === kind)

  const { root, rows } = useMemo(() => {
    const rows = new Map<string, { row: ClusterObject; type: ResourceType }>()
    const owned = new Map<string, ClusterObject[]>()
    const live = new Map<string, ClusterObject>()
    for (const l of lists) {
      for (const obj of l.data?.items ?? []) {
        live.set(ownerKey(obj.kind, obj.metadata.namespace, obj.metadata.name), obj)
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
      return { id, kind, name, icon: iconForKind(kind, group), badges, href: ref ? paths.object(ref) : undefined }
    }

    // Owner references can loop in broken clusters; each object appears once.
    const seen = new Set<string>()
    const childrenOf = (kind: string, namespace: string | undefined, name: string): GraphNode[] =>
      (owned.get(ownerKey(kind, namespace, name)) ?? [])
        .filter((o) => !seen.has(o.metadata.uid ?? `${o.kind}/${o.metadata.name}`) && seen.add(o.metadata.uid ?? `${o.kind}/${o.metadata.name}`))
        .map((o) => {
          const { group, version } = parseApiVersion(o.apiVersion)
          const n = node(group, version, o.kind, o.metadata.namespace, o.metadata.name, cluster, discovery.data, liveBadge(o), o)
          return { ...n, children: childrenOf(o.kind, o.metadata.namespace, o.metadata.name).sort(byKindThenName) }
        })

    const managed = entries
      .map((e) => {
        const obj = widget.liveStatus ? live.get(ownerKey(e.kind, e.namespace, e.name)) : undefined
        const n = node(e.group ?? "", e.version, e.kind, e.namespace, e.name, cluster, discovery.data, [...badgesOf(widget.badges, e), ...(obj ? liveBadge(obj) : [])], obj)
        return { ...n, children: childrenOf(e.kind, e.namespace, e.name).sort(byKindThenName) }
      })
      .sort(byKindThenName)

    const { group, version } = parseApiVersion(source.apiVersion)
    const top = node(group, version, source.kind, source.metadata.namespace, source.metadata.name, source.$cluster, rootDiscovery.data, badgesOf(widget.rootBadges, source), source)
    return { root: { ...top, children: managed }, rows }
    // `lists` changes identity every render; its data only when a list refetches with changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists.map((l) => l.dataUpdatedAt).join(), entries, hidden, cluster, discovery.data, rootDiscovery.data, source, widget.badges, widget.rootBadges, widget.liveStatus])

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
    <WidgetFrame title={widget.title} description={widget.description}>
      <div className="flex flex-col gap-3">
        {failures.length > 0 && (
          <Alert>
            <AlertDescription className="text-xs">
              Some of this could not be read from <span className="font-mono">{cluster}</span>, so the graph may be incomplete:
              <ul className="mt-1 list-disc pl-4 font-mono">
                {failures.slice(0, 3).map((f) => (
                  <li key={f} className="break-words">{f}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {/* Past the bottom of the screen it scrolls inside; `fill` reaches it however small the tree. */}
        <ResourceGraph ref={graphRef} root={root} selectedId={selectedId} onOpen={onOpen} style={widget.fill ? { height: toBottom } : { maxHeight: toBottom ?? 420 }} />
        {!entries.length && <p className="text-xs text-muted-foreground">{widget.emptyText ?? `${source.kind} ${source.metadata.name} lists no resources.`}</p>}
      </div>
    </WidgetFrame>
  )
}
