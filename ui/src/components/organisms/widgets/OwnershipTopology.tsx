import { ArrowDownFromLine, Network } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router"
import { useDiscovery, useResource, useResourceLists } from "@/api/hooks"
import type { TopologySpec, TreeChildType, TreeWidget as TreeWidgetSpec } from "@/api/idp"
import { useResourceViews } from "@/api/idpHooks"
import type { ClusterObject, ListQuery, ObjectRef, ResourceType } from "@/api/types"
import { iconForKind } from "@/components/atoms/DynamicIcon"
import { ResourceGraph, type GraphNode, type ScreenPoint } from "@/components/molecules/ResourceGraph"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useFillHeight } from "@/hooks/use-fill-height"
import { matchesLabelSelector, parseApiVersion, selectorToString } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { paths } from "@/lib/routing"
import { renderString } from "@/lib/template"
import { storeClimb, storedClimb } from "@/lib/topologyPrefs"
import { useDetailsPanel } from "../detailsPanel"
import { byKindThenName, liveBadge, parseEntries } from "./treeNodes"
import { WidgetFrame } from "./WidgetFrame"

/**
 * What operators and controllers typically create, listed in each namespace
 * the tree reaches to find what its objects own: workloads, Jobs, Services,
 * volumes and config. Pods aren't: they're listed by the selectors views
 * declare (`topology.pods`), since a namespace can hold thousands. Secrets
 * are left out: they stay out of lists nobody asked for.
 */
export const DEFAULT_OWNED_TYPES: TreeChildType[] = [
  { group: "apps", version: "v1", resource: "deployments" },
  { group: "apps", version: "v1", resource: "statefulsets" },
  { group: "apps", version: "v1", resource: "daemonsets" },
  { group: "apps", version: "v1", resource: "replicasets" },
  { group: "batch", version: "v1", resource: "cronjobs" },
  { group: "batch", version: "v1", resource: "jobs" },
  { group: "", version: "v1", resource: "services" },
  { group: "discovery.k8s.io", version: "v1", resource: "endpointslices" },
  { group: "", version: "v1", resource: "persistentvolumeclaims" },
  { group: "", version: "v1", resource: "configmaps" },
  { group: "policy", version: "v1", resource: "poddisruptionbudgets" },
]

/**
 * What charts apply beside workloads, listed by an object's `topology.labels`
 * where it lists nothing itself (a HelmRelease): selected by the API server,
 * so only what names it comes back. RBAC, ServiceAccounts, CRDs, webhooks,
 * API services and classes; cluster-scoped ones cluster-wide, the rest where
 * it applies them. Secrets are left out, as above.
 */
export const DEFAULT_LABELED_TYPES: TreeChildType[] = [
  { group: "", version: "v1", resource: "serviceaccounts" },
  { group: "rbac.authorization.k8s.io", version: "v1", resource: "roles" },
  { group: "rbac.authorization.k8s.io", version: "v1", resource: "rolebindings" },
  { group: "rbac.authorization.k8s.io", version: "v1", resource: "clusterroles" },
  { group: "rbac.authorization.k8s.io", version: "v1", resource: "clusterrolebindings" },
  { group: "apiextensions.k8s.io", version: "v1", resource: "customresourcedefinitions" },
  { group: "admissionregistration.k8s.io", version: "v1", resource: "mutatingwebhookconfigurations" },
  { group: "admissionregistration.k8s.io", version: "v1", resource: "validatingwebhookconfigurations" },
  { group: "apiregistration.k8s.io", version: "v1", resource: "apiservices" },
  { group: "scheduling.k8s.io", version: "v1", resource: "priorityclasses" },
  { group: "networking.k8s.io", version: "v1", resource: "ingressclasses" },
  { group: "storage.k8s.io", version: "v1", resource: "storageclasses" },
]

/** Steps climbed at most, past which a chain is taken for a loop. */
const MAX_STEPS = 8

/** Pod selectors in one namespace from which its pods are listed once instead. */
const MERGE_SELECTORS_AT = 3

const isPods = (t: { group: string; resource: string }) => t.group === "" && t.resource === "pods"
const keyFor = (group: string, kind: string, namespace: string | undefined, name: string) => `${group}/${kind}/${namespace ?? ""}/${name}`
const keyOf = (o: ClusterObject) => keyFor(parseApiVersion(o.apiVersion).group, o.kind, o.metadata.namespace, o.metadata.name)
const queryKey = (q: ListQuery) => JSON.stringify([q.group, q.resource, q.namespace ?? "", q.labelSelector ?? ""])
const nodeId = (cluster: string, key: string) => `${cluster}/${key}`

/** A type's `topology`, from its ResourceView, with the kind that view targets. */
interface TypeTopology extends TopologySpec {
  group: string
  kind: string
}

/** The topologies ResourceViews declare, by the kinds `cluster` serves them as. */
function useTopologies(cluster: string) {
  const views = useResourceViews()
  const discovery = useDiscovery(cluster)
  return useMemo(() => {
    const all: TypeTopology[] = []
    for (const v of views.views) {
      const t = v.spec.topology && discovery.data?.find((x) => x.group === v.spec.target.group && x.resource === v.spec.target.resource)
      if (t) all.push({ ...v.spec.topology, group: t.group, kind: t.kind })
    }
    return {
      all,
      of: (group: string, kind: string) => all.find((x) => x.group === group && x.kind === kind),
      types: discovery.data,
      ready: !views.isPending && !discovery.isPending,
    }
    // `views.views` is a new array while there are none; `views.data` changes only with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [views.data, views.isPending, discovery.data, discovery.isPending])
}

/** A `topology` template rendered against an object: a selector or a namespace, or nothing where it reads what isn't there. */
function rendered(tpl: string | undefined, obj: ClusterObject): string | undefined {
  if (!tpl) return undefined
  const missing: string[] = []
  const v = renderString(tpl, { object: obj }, missing)
  if (missing.length) return undefined
  // A label map (`spec.selector.matchLabels`) becomes `k=v,…`; an empty one selects nothing here, not everything.
  if (v && typeof v === "object") return selectorToString(v as Record<string, string>) || undefined
  return typeof v === "string" && v.trim() ? v : undefined
}

/** What an object is managed by, one step up. */
interface Up {
  group: string
  kind: string
  name: string
  /** Where the labels name one; else, for a namespaced type, the object's own. */
  namespace?: string
  uid?: string
  via: "owner" | "labels"
}

/**
 * Its controller (else the first owner it names), or with no owner, the
 * object a view's `topology.labels` say applied it (a Kustomization), which
 * isn't itself: Flux's root Kustomization labels itself.
 */
function upOf(o: ClusterObject, topologies: TypeTopology[]): Up | undefined {
  const ref = o.metadata.ownerReferences?.find((r) => r.controller) ?? o.metadata.ownerReferences?.[0]
  if (ref) return { group: parseApiVersion(ref.apiVersion).group, kind: ref.kind, name: ref.name, namespace: o.metadata.namespace, uid: ref.uid, via: "owner" }
  for (const t of topologies) {
    const name = t.labels && o.metadata.labels?.[t.labels.name]
    if (!name) continue
    const namespace = (t.labels?.namespace && o.metadata.labels?.[t.labels.namespace]) || o.metadata.namespace
    if (keyFor(t.group, t.kind, namespace, name) === keyOf(o)) continue
    return { group: t.group, kind: t.kind, name, namespace, via: "labels" }
  }
  return undefined
}

/**
 * Arriving from another object's topology by clicking this one in it: how
 * that graph was seen, kept, and where on the screen this node was.
 */
export interface TopologyMove {
  climb: boolean
  anchor?: ScreenPoint
}

/** The tab a node of the graph opens its object on. */
export const TOPOLOGY_TAB_ID = "topology"

/** The source's topology: see `TreeWidget.owners` in `api/idp.ts`. */
export function OwnershipTopology({ widget, source }: { widget: TreeWidgetSpec; source: ClusterObject }) {
  // Its whole hierarchy, or from it down: as the graph it was reached through had it, else the viewer's
  // last pick for the type, else the widget's. Only a pick here is remembered.
  const arrived = (useLocation().state as { topology?: TopologyMove } | null)?.topology
  const type = `${parseApiVersion(source.apiVersion).group}/${source.kind}`
  const [climb, setClimb] = useState(() => arrived?.climb ?? storedClimb(type) ?? widget.climb !== false)
  const pick = (v: boolean) => {
    setClimb(v)
    storeClimb(type, v)
  }
  const actions = <ScopeToggle climb={climb} onChange={pick} />
  const move = { climb, anchor: arrived?.anchor }
  return climb ? <Climb widget={widget} at={source} path={[]} actions={actions} move={move} /> : <OwnershipTree widget={widget} path={[source]} actions={actions} move={move} />
}

/** Whole hierarchy or from here, beside the graph. */
function ScopeToggle({ climb, onChange }: { climb: boolean; onChange: (climb: boolean) => void }) {
  // A `title`, not a Tooltip: its trigger's `data-state` would hide which item is on.
  const item = (value: string, icon: ReactNode, label: string, tip: string) => (
    <ToggleGroupItem value={value} aria-label={label} title={`${label}: ${tip}`} className="gap-1.5 px-2.5 text-xs">
      {icon}
      <span className="hidden @3xl:inline">{label}</span>
    </ToggleGroupItem>
  )
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={climb ? "all" : "here"} onValueChange={(v) => v && onChange(v === "all")}>
      {item("all", <Network className="size-3.5" />, "Whole hierarchy", "From the top of what manages it")}
      {item("here", <ArrowDownFromLine className="size-3.5" />, "From here", "It and what it manages")}
    </ToggleGroup>
  )
}

/**
 * Climbs from `at` to what manages it, one level per render (each its own
 * watched object), and draws the tree from the topmost one it may read.
 * `path` is what was climbed through, from the source up.
 */
function Climb({ widget, at, path, actions, move }: { widget: TreeWidgetSpec; at: ClusterObject; path: ClusterObject[]; actions: ReactNode; move: TopologyMove }) {
  const topo = useTopologies(at.$cluster)
  const climbed = useMemo(() => [...path, at], [path, at])
  const up = topo.ready ? upOf(at, topo.all) : undefined
  const loops = !!up && (climbed.length > MAX_STEPS || climbed.some((o) => (up.uid ? o.metadata.uid === up.uid : keyOf(o) === keyFor(up.group, up.kind, up.namespace, up.name))))
  const follow = up && !loops ? up : undefined
  // Owners are in their object's namespace, or cluster-scoped.
  const type = follow && topo.types?.find((t) => t.group === follow.group && t.kind === follow.kind)
  const ref: ObjectRef | null = type && follow ? { cluster: at.$cluster, group: type.group, version: type.version, resource: type.resource, ...(type.namespaced ? { namespace: follow.namespace } : {}), name: follow.name } : null
  const parent = useResource(ref)

  if (!topo.ready || (ref && parent.isPending)) {
    return (
      <WidgetFrame title={widget.title} description={widget.description} actions={actions}>
        <p className="py-8 text-center text-sm text-muted-foreground">
          Finding what manages {at.kind} {at.metadata.name}…
        </p>
      </WidgetFrame>
    )
  }
  if (follow && parent.data && (!follow.uid || parent.data.metadata.uid === follow.uid)) return <Climb key={keyOf(parent.data)} widget={widget} at={parent.data} path={climbed} actions={actions} move={move} />
  // The top: nothing manages it, or what does can't be read (no access, gone, a type the cluster doesn't serve).
  return <OwnershipTree widget={widget} path={climbed} unread={follow} actions={actions} move={move} />
}

/**
 * Everything the top of `path` manages: what it lists (`topology.resources`),
 * what names it by `ownerReferences` or `topology.labels`, and down again,
 * found by listing, as the user, the namespaces of `path` (and where its
 * objects apply what they label), and Pods by the selectors views declare.
 */
function OwnershipTree({ widget, path, unread, actions, move }: { widget: TreeWidgetSpec; path: ClusterObject[]; unread?: Up; actions: ReactNode; move: TopologyMove }) {
  const current = path[0]
  const top = path[path.length - 1]
  const cluster = top.$cluster
  const panel = useDetailsPanel()
  const navigate = useNavigate()
  // Down to the bottom of the screen, less the card's padding and border and the page's.
  const [graphRef, toBottom] = useFillHeight<HTMLDivElement>({ gap: 44 })
  const topo = useTopologies(cluster)
  const hidden = useMemo(() => new Set(widget.hideKinds ?? []), [widget.hideKinds])
  const typeOf = (group: string, kind: string): ResourceType | undefined => topo.types?.find((t) => t.group === group && t.kind === kind)

  // The namespaces of what was climbed through, where those apply what they label (a HelmRelease's
  // target namespace), and those of what the source itself lists (a Kustomization's inventory), each
  // listed for the default types and those climbed through. What the source lists is listed by its own
  // types too, for each one's live status. Elsewhere, what the top lists shows as listed.
  const base = useMemo<ListQuery[]>(() => {
    const namespaces = new Set<string>()
    for (const o of path) {
      if (o.metadata.namespace) namespaces.add(o.metadata.namespace)
      const t = topo.of(parseApiVersion(o.apiVersion).group, o.kind)
      const where = t?.labels ? rendered(t.namespace, o) : undefined
      if (where) namespaces.add(where)
    }
    const own = topo.of(parseApiVersion(current.apiVersion).group, current.kind)
    const entryLists: ListQuery[] = []
    for (const e of own?.resources ? parseEntries(getPath(current, own.resources), own.entries) : []) {
      const t = topo.types?.find((x) => x.group === (e.group ?? "") && x.kind === e.kind)
      if (!t || hidden.has(e.kind)) continue
      const namespace = t.namespaced ? e.namespace || current.metadata.namespace : undefined
      if (namespace) namespaces.add(namespace)
      if (!isPods(t)) entryLists.push({ cluster, group: t.group, version: t.version, resource: t.resource, ...(namespace ? { namespace } : {}) })
    }
    const types = [...(widget.children ?? DEFAULT_OWNED_TYPES)]
    for (const o of path) {
      const t = topo.types?.find((x) => x.group === parseApiVersion(o.apiVersion).group && x.kind === o.kind)
      if (t?.namespaced && !types.some((x) => x.group === t.group && x.resource === t.resource)) types.push({ group: t.group, version: t.version, resource: t.resource })
    }
    // Only what the cluster serves: a type it doesn't would fail the graph's lists for nothing.
    const served = types.filter((t) => !isPods(t) && topo.types?.some((x) => x.group === t.group && x.resource === t.resource))
    // What applies by labels and lists nothing (a HelmRelease) has the rest of what it applied listed by
    // those labels: cluster-scoped objects (its ClusterRoles, CRDs) are in no namespace listed above.
    const labeledLists: ListQuery[] = []
    for (const o of path) {
      const t = topo.of(parseApiVersion(o.apiVersion).group, o.kind)
      if (!t?.labels || t.resources) continue
      const labelSelector = [`${t.labels.name}=${o.metadata.name}`, ...(t.labels.namespace && o.metadata.namespace ? [`${t.labels.namespace}=${o.metadata.namespace}`] : [])].join(",")
      const where = rendered(t.namespace, o) ?? o.metadata.namespace
      for (const want of DEFAULT_LABELED_TYPES) {
        const type = topo.types?.find((x) => x.group === want.group && x.resource === want.resource)
        if (!type || (type.namespaced && !where)) continue
        labeledLists.push({ cluster, group: type.group, version: type.version, resource: type.resource, labelSelector, ...(type.namespaced ? { namespace: where } : {}) })
      }
    }
    const all = [...[...namespaces].flatMap((namespace) => served.map((t) => ({ cluster, namespace, ...t }))), ...entryLists, ...labeledLists]
    return [...new Map(all.map((q) => [queryKey(q), q])).values()]
  }, [path, current, topo, hidden, widget.children, cluster])
  const baseLists = useResourceLists(base)

  // The tree from what's listed: `wanted` is the Pods its objects say are theirs.
  const build = (objects: ClusterObject[]) => {
    const live = new Map<string, ClusterObject>()
    for (const o of [...path, ...objects]) live.set(keyOf(o), o)
    const owned = new Map<string, ClusterObject[]>()
    const labeled = new Map<string, ClusterObject[]>()
    const push = (m: Map<string, ClusterObject[]>, k: string, o: ClusterObject) => m.set(k, [...(m.get(k) ?? []), o])
    for (const o of live.values()) {
      if (hidden.has(o.kind)) continue
      // By uid too, for live owners: a cluster-scoped one (a mirror pod's Node) isn't in its objects' namespace.
      for (const r of o.metadata.ownerReferences ?? []) {
        push(owned, r.uid, o)
        push(owned, keyFor(parseApiVersion(r.apiVersion).group, r.kind, o.metadata.namespace, r.name), o)
      }
      const up = o.metadata.ownerReferences?.length ? undefined : upOf(o, topo.all)
      if (up) push(labeled, keyFor(up.group, up.kind, typeOf(up.group, up.kind)?.namespaced === false ? undefined : up.namespace, up.name), o)
    }

    const wanted = new Map<string, ListQuery>()
    const seen = new Set<string>()
    // `podsListed`: an object above already lists this one's pods (a Deployment's selector, its ReplicaSets'),
    // so its own selector would only be another watch of the same pods.
    const node = (group: string, version: string | undefined, kind: string, namespace: string | undefined, name: string, obj?: ClusterObject, podsListed = false): GraphNode => {
      const key = keyFor(group, kind, namespace, name)
      const id = nodeId(cluster, key)
      seen.add(id)
      const t = typeOf(group, kind)
      const ref = t && { cluster, group, version: version ?? t.version, resource: t.resource, namespace, name }
      const spec = topo.of(group, kind)
      const children: GraphNode[] = []
      const visit = (o: ClusterObject) => {
        const { group: g, version: v } = parseApiVersion(o.apiVersion)
        if (!seen.has(nodeId(cluster, keyOf(o)))) children.push(node(g, v, o.kind, o.metadata.namespace, o.metadata.name, o, listed))
      }
      let listed = podsListed
      if (!listed && obj && spec?.pods && namespace) {
        const labelSelector = rendered(spec.pods, obj)
        if (labelSelector) {
          const q = { cluster, group: "", version: "v1", resource: "pods", namespace, labelSelector }
          wanted.set(queryKey(q), q)
          listed = true
        }
      }
      // What it lists: live where its namespace is listed, else as listed.
      if (obj && spec?.resources) {
        for (const e of parseEntries(getPath(obj, spec.resources), spec.entries)) {
          const g = e.group ?? ""
          const ns = e.namespace || (typeOf(g, e.kind)?.namespaced ? namespace : undefined)
          const k = keyFor(g, e.kind, ns, e.name)
          if (hidden.has(e.kind) || seen.has(nodeId(cluster, k))) continue
          const o = live.get(k)
          if (o) visit(o)
          else children.push(node(g, e.version, e.kind, ns, e.name, undefined, listed))
        }
      }
      for (const o of (obj?.metadata.uid && owned.get(obj.metadata.uid)) || owned.get(key) || []) visit(o)
      for (const o of labeled.get(key) ?? []) visit(o)
      return { id, kind, name, icon: iconForKind(kind, group), badges: obj ? liveBadge(obj) : [], href: ref ? `${paths.object(ref)}?tab=${TOPOLOGY_TAB_ID}` : undefined, children: children.sort(byKindThenName) }
    }
    const { group, version } = parseApiVersion(top.apiVersion)
    const root = node(group, version, top.kind, top.metadata.namespace, top.metadata.name, top)
    return { root, wanted }
  }

  const first = useMemo(
    () => build(baseLists.flatMap((l) => l.data?.items ?? [])),
    // `baseLists` changes identity every render; its data only when a list refetches with changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseLists.map((l) => l.dataUpdatedAt).join(), path, topo, hidden],
  )
  // A list per selector is a watch per selector, and none is shared: past a few in a namespace, its pods
  // are listed once instead (as its Pods screen lists them, which shares that list), matched by owner here.
  // So is a pod's whose owner says nothing of its pods, for its siblings.
  const podQueries = useMemo(() => {
    const wanted = [...first.wanted.values()]
    const covered = wanted.some((q) => q.namespace === current.metadata.namespace && matchesLabelSelector(current.metadata.labels, q.labelSelector))
    const whole = new Set<string>()
    if (current.kind === "Pod" && path.length > 1 && !covered && current.metadata.namespace) whole.add(current.metadata.namespace)
    const perNamespace = new Map<string, number>()
    for (const q of wanted) perNamespace.set(q.namespace!, (perNamespace.get(q.namespace!) ?? 0) + 1)
    for (const [ns, n] of perNamespace) if (n >= MERGE_SELECTORS_AT) whole.add(ns)
    return [
      ...[...whole].map((namespace) => ({ cluster, group: "", version: "v1", resource: "pods", namespace })),
      ...wanted.filter((q) => !whole.has(q.namespace!)),
    ]
  }, [first, current, path.length, cluster])
  const podLists = useResourceLists(podQueries)
  const lists = [...baseLists, ...podLists]
  const { root } = useMemo(
    () => (podQueries.length ? build(lists.flatMap((l) => l.data?.items ?? [])) : first),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [first, podQueries, podLists.map((l) => l.dataUpdatedAt).join()],
  )

  // An unreachable cluster fails every list the same way; say it once.
  const failures = [...new Set(lists.flatMap((l) => [...(l.error ? [(l.error as Error).message] : []), ...(l.data?.errors ?? []).map((e) => e.message)]))]

  const currentId = nodeId(cluster, keyOf(current))
  // A node switches to its object, on this tab, the graph seen the same way and the node where it was
  // clicked: so the graph is walked object by object. Inside the details panel nodes are plain links.
  const onOpen = panel.inPanel
    ? undefined
    : (n: GraphNode, at: ScreenPoint) => {
        if (n.id !== currentId && n.href) navigate(n.href, { state: { topology: { climb: move.climb, anchor: at } satisfies TopologyMove } })
      }

  return (
    <WidgetFrame title={widget.title} description={widget.description} actions={actions}>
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
        <ResourceGraph ref={graphRef} root={root} currentId={currentId} anchor={move.anchor} onOpen={onOpen} style={widget.fill ? { height: toBottom } : { maxHeight: toBottom ?? 420 }} />
        {unread && (
          <p className="text-xs text-muted-foreground">
            {top.kind} {top.metadata.name} is {unread.via === "owner" ? "owned" : "managed, as its labels say,"} by{" "}
            <span className="font-mono">
              {unread.kind} {unread.name}
            </span>
            , which could not be read.
          </p>
        )}
        {!root.children?.length && !unread && (
          <p className="text-xs text-muted-foreground">{widget.emptyText ?? `Nothing manages ${top.kind} ${top.metadata.name}, and it manages nothing.`}</p>
        )}
      </div>
    </WidgetFrame>
  )
}
