import { useMemo } from "react"
import { useDiscovery, useResource, useResourceLists } from "@/api/hooks"
import type { Column, TreeChildType, TreeWidget as TreeWidgetSpec } from "@/api/idp"
import type { ClusterObject, ListQuery, ObjectRef, OwnerReference, ResourceType } from "@/api/types"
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

/**
 * What operators and controllers typically create, listed with `owners` to
 * find an object's descendants: whatever owns the workloads, Services,
 * volumes and config it made. Secrets are left out: they stay out of lists
 * nobody asked for.
 */
export const DEFAULT_OWNED_TYPES: TreeChildType[] = [
  { group: "apps", version: "v1", resource: "deployments" },
  { group: "apps", version: "v1", resource: "statefulsets" },
  { group: "apps", version: "v1", resource: "daemonsets" },
  { group: "apps", version: "v1", resource: "replicasets" },
  { group: "", version: "v1", resource: "pods" },
  { group: "batch", version: "v1", resource: "cronjobs" },
  { group: "batch", version: "v1", resource: "jobs" },
  { group: "", version: "v1", resource: "services" },
  { group: "discovery.k8s.io", version: "v1", resource: "endpointslices" },
  { group: "", version: "v1", resource: "persistentvolumeclaims" },
  { group: "", version: "v1", resource: "configmaps" },
  { group: "policy", version: "v1", resource: "poddisruptionbudgets" },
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

const NONE: ClusterObject[] = []

/** Owners climbed at most, past which a chain is taken for a loop. */
const MAX_OWNERS = 8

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

const nodeId = (cluster: string, group: string, kind: string, namespace: string | undefined, name: string) => `${cluster}/${group}/${kind}/${namespace ?? ""}/${name}`

/** A `LabelSelector` (`matchLabels`, `matchExpressions`) as a query's `labelSelector`. */
function labelSelectorString(sel: { matchLabels?: Record<string, string>; matchExpressions?: { key: string; operator: string; values?: string[] }[] } | undefined): string | undefined {
  const terms = [
    ...Object.entries(sel?.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`),
    ...(sel?.matchExpressions ?? []).map((e) =>
      e.operator === "In" ? `${e.key} in (${(e.values ?? []).join(",")})` : e.operator === "NotIn" ? `${e.key} notin (${(e.values ?? []).join(",")})` : e.operator === "Exists" ? e.key : `!${e.key}`,
    ),
  ]
  return terms.length ? terms.join(",") : undefined
}

/** Built-in types whose `spec.selector` is, by validation, their pods' (and a Deployment's, its ReplicaSets'). */
const SELECTS_ITS_PODS = new Set(["apps/Deployment", "apps/ReplicaSet", "apps/StatefulSet", "apps/DaemonSet", "batch/Job"])

/**
 * The selector of the pods an object runs, to list only those: a type with a
 * scale subresource reports it as a string in `status.selector` (its
 * `labelSelectorPath`, which HPAs read: an Alertmanager, a Prometheus), and
 * Kubernetes' own workloads have it in `spec.selector`. A selector of
 * anything else (a ServiceMonitor's Services) is never taken.
 */
function podSelectorOf(o: ClusterObject): string | undefined {
  if (typeof o.status?.selector === "string" && o.status.selector.trim()) return o.status.selector
  return SELECTS_ITS_PODS.has(`${parseApiVersion(o.apiVersion).group}/${o.kind}`) ? labelSelectorString(o.spec?.selector) : undefined
}

/** The owner an object is followed up to: its controller, else the first it names. */
const ownerOf = (o: ClusterObject): OwnerReference | undefined => o.metadata.ownerReferences?.find((r) => r.controller) ?? o.metadata.ownerReferences?.[0]

/** Shows what an object manages as a graph: see `TreeWidget` in `api/idp.ts`. */
export function TreeWidget({ widget }: { widget: TreeWidgetSpec }) {
  const { value, missing } = useBound(widget.source)
  const source = !missing.length && value && typeof value === "object" ? (value as ClusterObject) : undefined
  if (source && !missing.length) return widget.owners ? <OwnerClimb key={source.metadata.uid} widget={widget} source={source} at={source} chain={[]} /> : <ResourceTree widget={widget} source={source} />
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

/**
 * Climbs from `at` to its owner, one level per render (each its own watched
 * object), and draws the tree from the topmost one it may read, with `source`
 * marked. `chain` is what was climbed through, so their types are listed too.
 */
function OwnerClimb({ widget, source, at, chain }: { widget: TreeWidgetSpec; source: ClusterObject; at: ClusterObject; chain: ClusterObject[] }) {
  const owner = ownerOf(at)
  const climbed = [...chain, at]
  const loops = !!owner && (climbed.length > MAX_OWNERS || climbed.some((o) => o.metadata.uid === owner.uid))
  const follow = owner && !loops ? owner : undefined
  const discovery = useDiscovery(follow ? at.$cluster : undefined)
  const { group, version } = follow ? parseApiVersion(follow.apiVersion) : { group: "", version: "" }
  const type = follow ? discovery.data?.find((t) => t.group === group && t.kind === follow.kind) : undefined
  // Owners are in their object's namespace, or cluster-scoped.
  const ref: ObjectRef | null = type && follow ? { cluster: at.$cluster, group, version, resource: type.resource, ...(type.namespaced ? { namespace: at.metadata.namespace } : {}), name: follow.name } : null
  const parent = useResource(ref)

  if (follow && (discovery.isPending || (ref && parent.isPending))) {
    return (
      <WidgetFrame title={widget.title} description={widget.description}>
        <p className="py-8 text-center text-sm text-muted-foreground">
          Finding what owns {at.kind} {at.metadata.name}…
        </p>
      </WidgetFrame>
    )
  }
  if (follow && parent.data?.metadata.uid === follow.uid) return <OwnerClimb key={follow.uid} widget={widget} source={source} at={parent.data} chain={climbed} />
  // The top: nothing owns it, or what does can't be read (no access, gone, a type the cluster doesn't serve).
  return <ResourceTree widget={widget} source={at} current={source} through={chain} unreadOwner={follow && `${follow.kind} ${follow.name}`} />
}

function ResourceTree({
  widget,
  source,
  current,
  through = NONE,
  unreadOwner,
}: {
  widget: TreeWidgetSpec
  source: ClusterObject
  /** With `owners`: the object the tree is seen from, marked on it. */
  current?: ClusterObject
  /** With `owners`: the objects between `current` and `source`, which owns them. */
  through?: ClusterObject[]
  /** With `owners`: the owner of `source` that could not be read. */
  unreadOwner?: string
}) {
  const panel = useDetailsPanel()
  // Down to the bottom of the screen, less the card's padding and border and the page's.
  const [graphRef, toBottom] = useFillHeight<HTMLDivElement>({ gap: 44 })
  const cluster = widget.cluster && !widget.owners ? String(getPath(source, widget.cluster) ?? "") : source.$cluster
  const hidden = useMemo(() => new Set(widget.hideKinds ?? []), [widget.hideKinds])
  const listed = widget.owners || !widget.resources ? undefined : getPath(source, widget.resources)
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
  // With `owners`, also the types of what was climbed through, so the path down to `current` is
  // there whatever the defaults list (a Deployment an operator owns), in `current`'s namespace.
  const childTypes = useMemo(() => {
    const types = [...(widget.children ?? (widget.owners ? DEFAULT_OWNED_TYPES : DEFAULT_TREE_CHILDREN))]
    for (const o of current ? [...through, current] : []) {
      const { group, version } = parseApiVersion(o.apiVersion)
      const t = rootDiscovery.data?.find((x) => x.group === group && x.kind === o.kind)
      if (t && !types.some((x) => x.group === group && x.resource === t.resource)) types.push({ group, version, resource: t.resource })
    }
    return types
  }, [widget.children, current, through, rootDiscovery.data])
  const queries = useMemo<ListQuery[]>(() => {
    if (!cluster) return []
    const namespaces = current
      ? [current.metadata.namespace ?? source.metadata.namespace].filter((n): n is string => !!n)
      : [...new Set(entries.map((e) => e.namespace).filter((n): n is string => !!n))]
    // Only what the cluster serves: a type it doesn't would fail the graph's lists for nothing.
    const served = current ? childTypes.filter((t) => rootDiscovery.data?.some((x) => x.group === t.group && x.resource === t.resource)) : childTypes
    // A namespace can hold thousands of pods: with `owners`, only the top owner's are listed, where
    // it says which (and a Deployment's ReplicaSets, which carry its pods' labels). The rest can't be
    // narrowed: nothing selects by owner, and labels are each operator's own.
    const pods = current ? podSelectorOf(source) : undefined
    const narrowed = (t: TreeChildType) => !!pods && ((t.group === "" && t.resource === "pods") || (t.group === "apps" && t.resource === "replicasets" && source.kind === "Deployment"))
    const children = namespaces.flatMap((namespace) => served.map((t) => ({ cluster, namespace, ...t, ...(narrowed(t) ? { labelSelector: pods } : {}) })))
    const own = widget.liveStatus
      ? entries.flatMap((e) => {
          const t = discovery.data?.find((x) => x.group === (e.group ?? "") && x.kind === e.kind)
          return t ? [{ cluster, group: t.group, version: t.version, resource: t.resource, ...(t.namespaced && e.namespace ? { namespace: e.namespace } : {}) }] : []
        })
      : []
    const unique = new Map([...children, ...own].map((q) => [JSON.stringify([q.group, q.resource, q.namespace ?? ""]), q]))
    return [...unique.values()]
  }, [cluster, entries, childTypes, widget.liveStatus, discovery.data, current, source, rootDiscovery.data])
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
          // By uid too, for live owners: a cluster-scoped one (a mirror pod's Node) isn't in its objects' namespace.
          for (const k of [ownerKey(o.kind, obj.metadata.namespace, o.name), o.uid]) if (k) owned.set(k, [...(owned.get(k) ?? []), obj])
        }
      }
    }

    const node = (group: string, version: string | undefined, kind: string, namespace: string | undefined, name: string, clusterName: string, types: ResourceType[] | undefined, badges: GraphBadge[], live?: ClusterObject): GraphNode => {
      const id = nodeId(clusterName, group, kind, namespace, name)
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
    const childrenOf = (kind: string, namespace: string | undefined, name: string, uid?: string): GraphNode[] =>
      ((uid && owned.get(uid)) || owned.get(ownerKey(kind, namespace, name)) || [])
        .filter((o) => !seen.has(o.metadata.uid ?? `${o.kind}/${o.metadata.name}`) && seen.add(o.metadata.uid ?? `${o.kind}/${o.metadata.name}`))
        .map((o) => {
          const { group, version } = parseApiVersion(o.apiVersion)
          const n = node(group, version, o.kind, o.metadata.namespace, o.metadata.name, cluster, discovery.data, liveBadge(o), o)
          return { ...n, children: childrenOf(o.kind, o.metadata.namespace, o.metadata.name, o.metadata.uid).sort(byKindThenName) }
        })

    const managed = entries
      .map((e) => {
        const obj = widget.liveStatus ? live.get(ownerKey(e.kind, e.namespace, e.name)) : undefined
        const n = node(e.group ?? "", e.version, e.kind, e.namespace, e.name, cluster, discovery.data, [...badgesOf(widget.badges, e), ...(obj ? liveBadge(obj) : [])], obj)
        return { ...n, children: childrenOf(e.kind, e.namespace, e.name).sort(byKindThenName) }
      })
      .sort(byKindThenName)

    const { group, version } = parseApiVersion(source.apiVersion)
    const rootBadges = widget.owners ? [...badgesOf(widget.rootBadges, source), ...liveBadge(source)] : badgesOf(widget.rootBadges, source)
    const top = node(group, version, source.kind, source.metadata.namespace, source.metadata.name, source.$cluster, rootDiscovery.data, rootBadges, source)
    if (widget.owners) {
      seen.add(source.metadata.uid ?? `${source.kind}/${source.metadata.name}`)
      return { root: { ...top, children: childrenOf(source.kind, source.metadata.namespace, source.metadata.name, source.metadata.uid).sort(byKindThenName) }, rows }
    }
    return { root: { ...top, children: managed }, rows }
    // `lists` changes identity every render; its data only when a list refetches with changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists.map((l) => l.dataUpdatedAt).join(), entries, hidden, cluster, discovery.data, rootDiscovery.data, source, widget.badges, widget.rootBadges, widget.liveStatus, widget.owners])

  const currentId = current && nodeId(current.$cluster, parseApiVersion(current.apiVersion).group, current.kind, current.metadata.namespace, current.metadata.name)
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
        <ResourceGraph ref={graphRef} root={root} selectedId={selectedId} currentId={currentId} onOpen={onOpen} style={widget.fill ? { height: toBottom } : { maxHeight: toBottom ?? 420 }} />
        {unreadOwner && (
          <p className="text-xs text-muted-foreground">
            {source.kind} {source.metadata.name} is owned by <span className="font-mono">{unreadOwner}</span>, which could not be read.
          </p>
        )}
        {widget.owners
          ? !root.children?.length && !unreadOwner && <p className="text-xs text-muted-foreground">{widget.emptyText ?? `${source.kind} ${source.metadata.name} has no owner and owns nothing.`}</p>
          : !entries.length && <p className="text-xs text-muted-foreground">{widget.emptyText ?? `${source.kind} ${source.metadata.name} lists no resources.`}</p>}
      </div>
    </WidgetFrame>
  )
}
