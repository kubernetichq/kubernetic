import { useMemo } from "react"
import { useLocation, useNavigate } from "react-router"
import { useDiscovery, useResource, useResourceList, useResourceLists } from "@/api/hooks"
import type { OrderBy, TopologyBadge, TopologyChild, TopologySpec, TreeChildType, TreeWidget as TreeWidgetSpec, TypeRequirement, View, Where } from "@/api/idp"
import { useClusters, useViews } from "@/api/idpHooks"
import type { ApiError, ClusterObject, ListQuery, ObjectRef, ResourceType } from "@/api/types"
import { iconForKind } from "@/components/atoms/DynamicIcon"
import { ResourceGraph, type GraphBadge, type GraphNode, type ScreenPoint } from "@/components/molecules/ResourceGraph"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { useFillHeight } from "@/hooks/use-fill-height"
import { findTargeting, isAnyResource, typesOf } from "@/lib/anyType"
import { matchesLabelSelector, parseApiVersion } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { pathValues } from "@/lib/quantity"
import { slimPath, slimQuery, slimStatus, slimTemplate, slimWhere } from "@/lib/slim"
import { matchesWhere } from "@/lib/where"
import { paths } from "@/lib/routing"
import { compareBy } from "@/lib/order"
import { stepGraph } from "@/lib/stepGraph"
import { renderDeep } from "@/lib/template"
import { intentOf } from "@/lib/status"
import { clusterAt, renderTopology as rendered } from "@/lib/topology"
import { typeName } from "@/lib/requires"
import { useDetailsPanel } from "../detailsPanel"
import { badgesOf, byKindThenName, liveBadge, parseEntries } from "./treeNodes"
import { WidgetFrame } from "./WidgetFrame"

/**
 * What operators and controllers typically create, listed in each namespace
 * the tree reaches to find what its objects own: workloads, Jobs, Services,
 * volumes, config and autoscalers. Pods aren't: they're listed by the selectors views
 * declare (`topology.pods`), since a namespace can hold thousands. Secrets
 * are listed by their metadata alone (`metadataOnly`), as everywhere.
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
  { group: "", version: "v1", resource: "secrets" },
  { group: "policy", version: "v1", resource: "poddisruptionbudgets" },
  // KEDA makes an HPA for each ScaledObject, and its HTTP add-on a ScaledObject for each HTTPScaledObject.
  { group: "autoscaling", version: "v2", resource: "horizontalpodautoscalers" },
  { group: "keda.sh", version: "v1alpha1", resource: "scaledobjects" },
]

/**
 * What charts apply beside workloads, listed by an object's `topology.labels`
 * where it lists nothing itself (a HelmRelease): selected by the API server,
 * so only what names it comes back. RBAC, ServiceAccounts, CRDs, webhooks,
 * API services and classes; cluster-scoped ones cluster-wide, the rest where
 * it applies them, and Secrets, by their metadata alone.
 */
export const DEFAULT_LABELED_TYPES: TreeChildType[] = [
  { group: "", version: "v1", resource: "serviceaccounts" },
  { group: "", version: "v1", resource: "secrets" },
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

/**
 * What a namespace's topology (`topology.contains`) leaves out of the types
 * listed there, which are all the namespaced ones the cluster serves: what
 * records rather than runs (Events, Endpoints the slices repeat, a
 * StatefulSet's ControllerRevisions, controllers' Leases, policy and Trivy
 * reports on each object); metrics-server's; what OLM's catalogs offer; the portal's
 * own. Secrets are in, by their metadata alone.
 */
export const NAMESPACE_SKIPPED: { group: string; resource?: string }[] = [
  { group: "", resource: "events" },
  { group: "", resource: "endpoints" },
  { group: "events.k8s.io", resource: "events" },
  { group: "apps", resource: "controllerrevisions" },
  { group: "coordination.k8s.io", resource: "leases" },
  { group: "wgpolicyk8s.io" },
  // Trivy Operator's reports, several for each container.
  { group: "aquasecurity.github.io" },
  { group: "metrics.k8s.io" },
  // What Operator Lifecycle Manager's catalogs offer, each package again in every namespace.
  { group: "packages.operators.coreos.com" },
  { group: "portal.kubernetic.com" },
]

/** Pod selectors in one namespace from which its pods are listed once instead. */
const MERGE_SELECTORS_AT = 3

/** How many of a type whose objects replace each other (`TopologyChild.newest`) show before the older ones stack. */
const NEWEST_SHOWN = 5

const isPods = (t: { group: string; resource: string }) => t.group === "" && t.resource === "pods"
const keyFor = (group: string, kind: string, namespace: string | undefined, name: string) => `${group}/${kind}/${namespace ?? ""}/${name}`
const keyOf = (o: ClusterObject) => keyFor(parseApiVersion(o.apiVersion).group, o.kind, o.metadata.namespace, o.metadata.name)
const queryKey = (q: ListQuery) => JSON.stringify([q.group, q.resource, q.namespace ?? "", q.labelSelector ?? ""])
const nodeId = (cluster: string, key: string) => `${cluster}/${key}`

/** A type's `topology`, from its View, with the kind that view targets, and of its `children` those served. */
interface TypeTopology extends Omit<TopologySpec, "children"> {
  group: string
  version: string
  resource: string
  kind: string
  namespaced: boolean
  children: (TopologyChild & { type: ResourceType })[]
}

/** The topologies Views declare, by the kinds `cluster` serves them as. */
function useTopologies(cluster: string) {
  const views = useViews()
  const discovery = useDiscovery(cluster)
  return useMemo(() => {
    const all: TypeTopology[] = []
    for (const v of views.views) {
      if (!v.spec.topology) continue
      const children = (v.spec.topology.children ?? []).flatMap((c) => typesOf(c, discovery.data).map((type) => ({ ...c, type })))
      for (const t of typesOf(v.spec.target, discovery.data)) {
        // A type with a View of its own isn't its group's (`resource: "*"`).
        if (isAnyResource(v.spec.target) && findTargeting(views.views, (x) => x.spec.target, t.group, t.resource) !== v) continue
        all.push({ ...v.spec.topology, group: t.group, version: t.version, resource: t.resource, kind: t.kind, namespaced: t.namespaced, children })
      }
    }
    return {
      all,
      of: (group: string, kind: string) => all.find((x) => x.group === group && x.kind === kind),
      /** What a type's list screen narrows it to (`ViewSpec.labelSelector`), to list it by here too. */
      narrowed: (t: { group: string; resource: string }) => {
        const labelSelector = findTargeting(views.views, (v) => v.spec.target, t.group, t.resource)?.spec.labelSelector
        return labelSelector ? { labelSelector } : {}
      },
      types: discovery.data,
      error: discovery.error,
      ready: !views.isPending && !discovery.isPending,
    }
    // `views.views` is a new array while there are none; `views.data` changes only with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [views.data, views.isPending, discovery.data, discovery.isPending, discovery.error])
}

/**
 * Whether the graph may list a type by its objects' metadata and cells alone
 * (`ListQuery.metadataOnly`): what it reads of each (owners, labels, uid), its
 * status badge, and what its view's `topology` reads of it (its `pods`
 * selector, `badges`, `history`, `finished`, `order`) are all there, and what
 * finds it beneath others (`children`, of those that `hold` it only
 * `current`'s). What lists, selects, routes or hosts reads the rest.
 */
function slimInTopology(t: ResourceType, topologies: TypeTopology[], current: TypeTopology | undefined): boolean {
  if (!slimStatus(t)) return false
  if (!topologies.every((p) => p.children.every((c) => c.type !== t || (c.holds && p !== current) || (slimPath(c.by, t) && slimPath(c.newest, t))))) return false
  if (isPods(t) && !slimPath(current?.steps?.by, t)) return false
  const spec = topologies.find((x) => x.group === t.group && x.kind === t.kind)
  if (!spec) return true
  if (spec.resources || spec.selects || spec.sendsTo || spec.hosts?.length) return false
  if (!spec.children.every((c) => slimPath(c.named, t))) return false
  if (spec.pods && !slimTemplate(spec.pods, t, [], { under: "object" })) return false
  return (spec.badges ?? []).every((b) => slimPath(b.path, t)) && slimWhere(spec.history, t) && slimWhere(spec.finished, t) && (spec.order ?? []).every((s) => slimPath(s.path, t))
}

/** A `topology` `where` rendered against an object, or nothing where it reads what isn't there. */
function renderedWhere(where: Where[] | undefined, obj: ClusterObject): Where[] | undefined {
  if (!where?.length) return undefined
  const missing: string[] = []
  const v = renderDeep(where, { object: obj }, missing)
  return missing.length ? undefined : v
}

/** An object traffic reaches, named by reference. */
interface Hop {
  group: string
  kind: string
  namespace?: string
  name: string
}

/**
 * What an object sends traffic to (`topology.sendsTo`), each once, with the labels of every rule naming it
 * and what the first such rule's traffic passes on its way (`through`: a Traefik route's middlewares).
 */
interface Target extends Hop {
  labels: string[]
  through: Hop[]
}

function targetsOf(obj: ClusterObject, spec: TopologySpec | undefined): Target[] {
  const s = spec?.sendsTo
  if (!s) return []
  // A name with `@` is another provider's (Traefik's `redirect@file`), not an object.
  const hops = (refs: unknown, defaultKind: string | undefined): Hop[] =>
    ((Array.isArray(refs) ? refs : [refs]) as ({ apiVersion?: string; group?: string; kind?: string; namespace?: string; name?: string } | undefined)[]).flatMap((r) => {
      const kind = r?.kind ?? defaultKind
      if (!r?.name || !kind || r.name.includes("@")) return []
      return [{ group: r.group ?? (r.apiVersion ? parseApiVersion(r.apiVersion).group : s.groups?.[kind]) ?? "", kind, namespace: r.namespace ?? obj.metadata.namespace, name: r.name }]
    })
  const out = new Map<string, Target>()
  const rules = getPath(obj, s.rules)
  for (const rule of Array.isArray(rules) ? rules : rules && typeof rules === "object" ? [rules] : []) {
    const items = s.label ? (s.label.items ? getPath(rule, s.label.items) : [rule]) : undefined
    // `/` matches everything: on the edge it would say nothing.
    const labels = s.label && Array.isArray(items) ? items.map((i) => getPath(i, s.label!.path)).filter((v): v is string => typeof v === "string" && !!v && v !== "/") : []
    const through = s.through ? hops(getPath(rule, s.through.refs), s.through.kind) : []
    for (const t of [s.refs].flat().flatMap((path) => hops(getPath(rule, path), s.kind))) {
      const key = keyFor(t.group, t.kind, t.namespace, t.name)
      const known = out.get(key) ?? { ...t, labels: [], through }
      for (const l of labels) if (!known.labels.includes(l)) known.labels.push(l)
      out.set(key, known)
    }
  }
  return [...out.values()]
}

/** Whether a type's `sendsTo` may name an object of `kind`: where it says no kind of its own (a Knative Trigger's), a Service. */
const maySendTo = (s: TopologySpec["sendsTo"], kind: string) => !!s && ((s.kind ?? "Service") === kind || !!s.groups?.[kind])

/** The workload an object scales (`topology.scales`), a Deployment when it says no kind. */
function scaledBy(obj: ClusterObject, spec: TopologySpec | undefined): Hop | undefined {
  const r = spec?.scales ? (getPath(obj, spec.scales) as { apiVersion?: string; kind?: string; name?: string } | undefined) : undefined
  if (!r?.name) return undefined
  return { group: r.apiVersion ? parseApiVersion(r.apiVersion).group : "apps", kind: r.kind ?? "Deployment", namespace: obj.metadata.namespace, name: r.name }
}

/** A view's `topology.badges` read off its object, or its `resourceBadges` off an entry: a list joined, nothing where empty. */
function viewBadges(o: unknown, badges: TopologyBadge[] | undefined): GraphBadge[] {
  return (badges ?? []).flatMap((b) => {
    const v = getPath(o, b.path)
    const value = Array.isArray(v) ? v.filter((x) => x != null && x !== "").join(", ") : v == null || typeof v === "object" ? "" : String(v)
    return value ? [{ label: b.label, value, ...(b.format === "status" ? { intent: intentOf(value) } : {}) }] : []
  })
}

/** The label a `by` path reads, when it reads one: the API server selects by it. */
const labelOf = (by: string | undefined) => (by ? /^metadata\.labels\["([^"]+)"\]$/.exec(by)?.[1] : undefined)

/** The objects whose `children` name `o` as theirs, by the field of it that names them. */
function parentsOf(o: ClusterObject, topologies: TypeTopology[]): { of: TypeTopology; child: TypeTopology["children"][number]; name: string; key: string }[] {
  const { group } = parseApiVersion(o.apiVersion)
  return topologies.flatMap((of) =>
    of.children.flatMap((child) => {
      if (!child.by || child.type.kind !== o.kind || child.type.group !== group) return []
      const v = child.by.includes("[*]") ? [...new Set(pathValues(o, child.by))] : getPath(o, child.by)
      // A kind names an object as names are written: in lower case.
      return (child.by === "kind" ? [o.kind.toLowerCase()] : Array.isArray(v) ? v : [v]).flatMap((name) => (typeof name === "string" && name ? [{ of, child, name, key: keyFor(of.group, of.kind, of.namespaced ? o.metadata.namespace : undefined, name) }] : []))
    }),
  )
}

/** Those of `topologies` whose objects may name `o` as beneath them (`TopologyChild.named`), with the path that does. */
const namersOf = (o: ClusterObject, topologies: TypeTopology[]) =>
  topologies.flatMap((of) => of.children.flatMap((c) => (c.named && c.type.kind === o.kind && c.type.group === parseApiVersion(o.apiVersion).group ? [{ of, named: c.named }] : [])))

/** Whether `below` is a type of `above`'s own: of two that name an object as theirs, the nearer to it. */
const isBeneath = (below: TypeTopology, above: TypeTopology) => above.children.some((c) => !c.holds && c.type.group === below.group && c.type.kind === below.kind)

/** What an object is managed by, one step up. */
interface Up {
  group: string
  kind: string
  name: string
  /** Where the labels name one; else, for a namespaced type, the object's own. */
  namespace?: string
  uid?: string
  via: "owner" | "labels" | "annotation" | "field"
}

/**
 * Its controller (else the first owner it names). With no owner, the one its
 * controller labelled it with (`topology.children`), before what a view's
 * `topology.labels` say applied it (a Kustomization), which isn't itself
 * (Flux's root Kustomization labels itself): Velero gives a backup all its
 * schedule's labels, Flux's too. Else the one another field of it names, the
 * nearest of several: a Postgres backup's schedule before its cluster.
 */
function upOf(o: ClusterObject, topologies: TypeTopology[]): Up | undefined {
  const ref = o.metadata.ownerReferences?.find((r) => r.controller) ?? o.metadata.ownerReferences?.[0]
  if (ref) return { group: parseApiVersion(ref.apiVersion).group, kind: ref.kind, name: ref.name, namespace: o.metadata.namespace, uid: ref.uid, via: "owner" }
  const parents = parentsOf(o, topologies).filter((p) => !p.child.holds)
  const nearest = (of: typeof parents): Up | undefined => {
    const p = of.find((p) => of.some((x) => isBeneath(p.of, x.of))) ?? of[0]
    return p && { group: p.of.group, kind: p.of.kind, name: p.name, namespace: o.metadata.namespace, via: "field" }
  }
  const labelled = nearest(parents.filter((p) => labelOf(p.child.by)))
  if (labelled) return labelled
  for (const t of topologies) {
    const name = t.labels && o.metadata.labels?.[t.labels.name]
    if (!name) continue
    const namespace = (t.labels?.namespace && o.metadata.labels?.[t.labels.namespace]) || o.metadata.namespace
    if (keyFor(t.group, t.kind, namespace, name) === keyOf(o)) continue
    return { group: t.group, kind: t.kind, name, namespace, via: "labels" }
  }
  return nearest(parents)
}

/** An object above another, and where it opens: maybe in another cluster (an Argo CD application). */
interface Above {
  object: ClusterObject
  ref: ObjectRef
}

/** What an annotation on an object says applied it (`topology.annotation`), or nothing where it was written for another. */
function annotatedBy(o: ClusterObject, views: View[]): { target: TypeRequirement; spec: TopologySpec; name: string; namespace?: string } | undefined {
  for (const { spec: v } of views) {
    const a = v.topology?.annotation
    const value = a && o.metadata.annotations?.[a.key]
    if (!value) continue
    const g = new RegExp(a.pattern).exec(value)?.groups
    if (!g?.name || (g.ofKind && g.ofKind !== o.kind) || (g.ofName && g.ofName !== o.metadata.name)) continue
    return { target: v.target, spec: v.topology!, name: g.name, namespace: g.namespace ?? a.namespace }
  }
}

/**
 * What an annotation on `o` says applied it, and where to read it: `o`'s own
 * cluster where that serves its type, else the only one that does. Nothing is
 * listed to find it: which of several it is in isn't known, so none is asked.
 * `isIt`: whether what was read there may have applied `o`, being no other's
 * of that name, deploying elsewhere. `null` looks for nothing.
 */
function useAnnotatedBy(o: ClusterObject | null, served: ResourceType[] | undefined): { up?: Up; ref: ObjectRef | null; isIt: (x: ClusterObject) => boolean; isPending: boolean } {
  const { views } = useViews()
  const { clusters, isPending } = useClusters()
  const by = o ? annotatedBy(o, views) : undefined
  const isType = (t: ResourceType) => t.group === by?.target.group && t.resource === by.target.resource
  const here = !!served?.some(isType)
  const serving = by && !here ? clusters.filter((c) => c.status?.resourceTypes?.includes(typeName(by.target))) : []
  const there = serving.length === 1 && serving[0].status?.phase !== "Unreachable" ? serving[0].metadata.name : undefined
  const cluster = by && here ? o!.$cluster : there
  const discovery = useDiscovery(cluster)
  if (!o || !by) return { ref: null, isIt: () => false, isPending: false }
  const type = discovery.data?.find(isType)
  const { name, namespace } = by
  // One that names itself (an application of applications) isn't above itself.
  if (type && type.kind === o.kind && name === o.metadata.name && namespace === o.metadata.namespace && cluster === o.$cluster) return { ref: null, isIt: () => false, isPending: false }
  return {
    up: { group: by.target.group, kind: type?.kind ?? by.target.resource, name, namespace, via: "annotation" },
    ref: cluster && type ? { cluster, group: type.group, version: type.version, resource: type.resource, ...(type.namespaced ? { namespace } : {}), name } : null,
    isIt: (x) => {
      const to = clusterAt(x, by.spec.cluster, clusters)
      return to === o.$cluster || !clusters.some((c) => c.metadata.name === to)
    },
    isPending: (!here && isPending) || (!!cluster && discovery.isPending),
  }
}

/**
 * What names `o` as beneath it (`TopologyChild.named`: a Subscription its
 * ClusterServiceVersion), found by listing what may in its namespace: `o`
 * says nothing of it. `null` looks for nothing; nor is a list the user may
 * not read a failure.
 */
function useNamedBy(o: ClusterObject | null, topologies: TypeTopology[]): { up?: Up; isPending: boolean } {
  const namers = o ? namersOf(o, topologies) : []
  const lists = useResourceLists(
    namers.map(({ of }) => ({ cluster: o!.$cluster, group: of.group, version: of.version, resource: of.resource, ...(of.namespaced && o!.metadata.namespace ? { namespace: o!.metadata.namespace } : {}) })),
  )
  const found = namers.flatMap(({ of, named }, i) => (lists[i]?.data?.items ?? []).filter((x) => getPath(x, named) === o!.metadata.name).map((x) => ({ of, x })))[0]
  return {
    up: found && { group: found.of.group, kind: found.of.kind, name: found.x.metadata.name, namespace: found.x.metadata.namespace, via: "field" },
    isPending: lists.some((l) => l.isPending),
  }
}

/**
 * Arriving from another object's topology by clicking this one in it: where
 * on the screen this node was.
 */
export interface TopologyMove {
  anchor?: ScreenPoint
}

/** The tab a node of the graph opens its object on. */
export const TOPOLOGY_TAB_ID = "topology"

/**
 * The source's topology: what manages it, one level up, with only it beneath,
 * and everything it manages in turn. Its parent's node switches to the parent,
 * so the hierarchy is walked a level at a time. See `TreeWidget.owners`.
 */
export function OwnershipTopology({ widget, source }: { widget: TreeWidgetSpec; source: ClusterObject }) {
  const anchor = (useLocation().state as { topology?: TopologyMove } | null)?.topology?.anchor
  const topo = useTopologies(source.$cluster)
  // Owners are in their object's namespace, or cluster-scoped.
  const refOf = (up: Up | undefined): ObjectRef | null => {
    // An owner's kind is as its controller wrote it (OpenShift's ingress operator: `daemonset`): the uid tells whether it is the one.
    const isKind = (kind: string) => (up?.via === "owner" ? kind.toLowerCase() === up.kind.toLowerCase() : kind === up?.kind)
    const type = up && topo.types?.find((t) => t.group === up.group && isKind(t.kind))
    return type && up ? { cluster: source.$cluster, group: type.group, version: type.version, resource: type.resource, ...(type.namespaced ? { namespace: up.namespace } : {}), name: up.name } : null
  }
  // What manages it may not be readable (no access, gone, a type the cluster doesn't serve).
  const readable = (up: Up | undefined, o: ClusterObject | undefined) => (up && o && (!up.uid || o.metadata.uid === up.uid) ? o : undefined)
  const marked = topo.ready ? upOf(source, topo.all) : undefined
  // What applied it comes before what a field of it names, as `upOf` has it of labels: so of an annotation.
  const annotated = useAnnotatedBy(topo.ready && (!marked || marked.via === "field") ? source : null, topo.types)
  const named = useNamedBy(topo.ready && !marked && !annotated.up && !annotated.isPending ? source : null, topo.all)
  const up = annotated.up ?? marked ?? named.up
  const ref = annotated.up ? annotated.ref : refOf(marked ?? named.up)
  const parentQuery = useResource(ref)
  const read = readable(up, parentQuery.data)
  const parent = read && annotated.up && !annotated.isIt(read) ? undefined : read
  // A parent that says little by itself (a Knative Configuration: `topology.passthrough`) has its own above it
  // too, which stands in for one that isn't drawn (a ReplicaSet: `topology.skipped`).
  const parentSpec = parent && topo.of(parseApiVersion(parent.apiVersion).group, parent.kind)
  const up2 = parent && (parentSpec?.passthrough || parentSpec?.skipped) ? upOf(parent, topo.all) : undefined
  const ref2 = up2 && keyFor(up2.group, up2.kind, up2.namespace, up2.name) !== keyOf(source) ? refOf(up2) : null
  const grandQuery = useResource(ref2)
  const grand = readable(up2, grandQuery.data)
  const skipParent = !!grand && !!parentSpec?.skipped
  const above = useMemo(
    () => [{ object: grand, ref: ref2 }, { object: skipParent ? undefined : parent, ref }].filter((a): a is Above => !!a.object && !!a.ref),
    // The refs are made each render, of what the objects are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [grand, parent, skipParent],
  )

  if (!topo.ready || annotated.isPending || named.isPending || (ref && parentQuery.isPending) || (ref2 && grandQuery.isPending)) {
    return <FindingAbove widget={widget} source={source} />
  }
  return <OwnershipTree key={above.map((a) => keyOf(a.object)).join()} widget={widget} current={source} above={above} unread={parent ? undefined : up} anchor={anchor} />
}

/** While what manages it is read: a card as tall as the graph's will be, so nothing moves when it comes. */
function FindingAbove({ widget, source }: { widget: TreeWidgetSpec; source: ClusterObject }) {
  const [ref, toBottom] = useFillHeight<HTMLDivElement>({ gap: 45 })
  return (
    <WidgetFrame title={widget.title} description={widget.description}>
      {/* The graph's own margin and padding: see `ResourceGraph`. */}
      <div ref={ref} className="-m-1 p-1" style={widget.fill ? { height: toBottom } : undefined}>
        <p className="py-8 text-center text-sm text-muted-foreground">
          Finding what manages {source.kind} {source.metadata.name}…
        </p>
      </div>
    </WidgetFrame>
  )
}

/**
 * Everything `current` manages: what it lists (`topology.resources`), what
 * names it by `ownerReferences`, `topology.labels` or a field of its own
 * (`topology.children`), and down again, found by listing, as the user, its
 * namespace, where it applies what it labels and where what it lists is, and
 * Pods by the selectors views declare; under
 * `above` (from the top down to its parent), each showing only the next.
 * What it lists may live in another cluster (`topology.cluster`): then all
 * beneath it is read there, and it stays in its own, as what's above it does
 * (which may be in a third: `useAnnotatedBy`).
 */
function OwnershipTree({ widget, current, above, unread, anchor }: { widget: TreeWidgetSpec; current: ClusterObject; above: Above[]; unread?: Up; anchor?: ScreenPoint }) {
  const home = current.$cluster
  const homeTopo = useTopologies(home)
  const own = homeTopo.of(parseApiVersion(current.apiVersion).group, current.kind)
  const { clusters } = useClusters()
  const cluster = clusterAt(current, own?.cluster, clusters)
  const thereTopo = useTopologies(cluster)
  const topo = cluster === home ? homeTopo : thereTopo
  const panel = useDetailsPanel()
  const navigate = useNavigate()
  // Down to the bottom of the screen, less the card's padding and border and the page's.
  const [graphRef, toBottom] = useFillHeight<HTMLDivElement>({ gap: 45 })
  const hidden = useMemo(() => new Set(widget.hideKinds ?? []), [widget.hideKinds])
  const typeOf = (group: string, kind: string, at = cluster): ResourceType | undefined => (at === home ? homeTopo : topo).types?.find((t) => t.group === group && t.kind === kind)
  const hrefOf = (ref: ObjectRef | undefined) => (ref ? `${paths.object(ref)}?tab=${TOPOLOGY_TAB_ID}` : undefined)

  // Its namespace, where it applies what it labels (a HelmRelease's target namespace), and those of what
  // it lists (a Kustomization's inventory), each listed for the default types; what it lists is listed by
  // its own types too, for each one's live status, and what it applies by labels by those labels.
  const base = useMemo<ListQuery[]>(() => {
    const namespaces = new Set<string>()
    if (current.metadata.namespace && cluster === home) namespaces.add(current.metadata.namespace)
    const where = own?.labels ? rendered(own.namespace, current) : undefined
    if (where) namespaces.add(where)
    const entryLists: ListQuery[] = []
    const entries = own?.resources ? parseEntries(getPath(current, own.resources), own.entries) : []
    for (const e of entries) {
      const t = topo.types?.find((x) => x.group === (e.group ?? "") && x.kind === e.kind)
      if (!t || hidden.has(e.kind)) continue
      const namespace = t.namespaced ? e.namespace || current.metadata.namespace : undefined
      if (namespace) namespaces.add(namespace)
      if (!isPods(t)) entryLists.push({ cluster, group: t.group, version: t.version, resource: t.resource, ...(namespace ? { namespace } : {}) })
    }
    // Only what the cluster serves: a type it doesn't would fail the graph's lists for nothing.
    const served = (widget.children ?? DEFAULT_OWNED_TYPES).filter((t) => !isPods(t) && topo.types?.some((x) => x.group === t.group && x.resource === t.resource))
    // What applies by labels and lists nothing (a HelmRelease of a Flux that kept no inventory yet) has the
    // rest of what it applied listed by those labels: cluster-scoped objects (its ClusterRoles, CRDs) are in no namespace listed above.
    const labeledLists: ListQuery[] = []
    if (own?.labels && !entries.length) {
      const labelSelector = [`${own.labels.name}=${current.metadata.name}`, ...(own.labels.namespace && current.metadata.namespace ? [`${own.labels.namespace}=${current.metadata.namespace}`] : [])].join(",")
      const at = where ?? current.metadata.namespace
      for (const want of DEFAULT_LABELED_TYPES) {
        const type = topo.types?.find((x) => x.group === want.group && x.resource === want.resource)
        if (!type || (type.namespaced && !at)) continue
        labeledLists.push({ cluster, group: type.group, version: type.version, resource: type.resource, labelSelector, ...(type.namespaced ? { namespace: at } : {}) })
      }
    }
    // Its own types beneath it and theirs in turn (a Schedule's Backups, their PodVolumeBackups): its own by
    // the label that names it where one does (a label's value has 63 characters at most), the rest as listed there.
    const childLists: ListQuery[] = []
    const walked = new Set<TypeTopology>()
    const listChildren = (of: TypeTopology | undefined) => {
      if (!of || walked.has(of)) return
      walked.add(of)
      for (const c of of.children) {
        if ((c.holds && of !== own) || hidden.has(c.type.kind)) continue
        // Named by their kind, all of a type are of one object: only the current one's types are listed.
        if (c.by === "kind" && of === own && c.type.kind.toLowerCase() !== current.metadata.name) continue
        const { group, version, resource, namespaced } = c.type
        const label = of === own && current.metadata.name.length <= 63 ? labelOf(c.by) : undefined
        if (!served.some((t) => t.group === group && t.resource === resource)) {
          childLists.push({ cluster, group, version, resource, ...(namespaced && current.metadata.namespace ? { namespace: current.metadata.namespace } : {}), ...(label ? { labelSelector: `${label}=${current.metadata.name}` } : topo.narrowed(c.type)) })
        }
        if (!c.holds) listChildren(topo.of(group, c.type.kind))
      }
    }
    listChildren(own)
    // What it sends traffic to (an HTTPRoute's Services), where they are, for their state and what they select;
    // and the workload it scales, for what that runs.
    const targetLists: ListQuery[] = []
    const scaled = scaledBy(current, own)
    for (const target of [...targetsOf(current, own).flatMap((t) => [...t.through, t]), ...(scaled ? [scaled] : [])]) {
      const t = topo.types?.find((x) => x.group === target.group && x.kind === target.kind)
      if (!t || isPods(t)) continue
      const namespace = t.namespaced ? target.namespace : undefined
      if (namespace) namespaces.add(namespace)
      targetLists.push({ cluster, group: t.group, version: t.version, resource: t.resource, ...(namespace ? { namespace } : {}) })
    }
    // The namespace it holds (a Namespace's): every namespaced type there, its pods whole (as its Pods screen lists them).
    const inside = rendered(own?.contains, current)
    const insideLists: ListQuery[] = []
    for (const type of inside ? (topo.types ?? []) : []) {
      if (!type.namespaced || hidden.has(type.kind) || NAMESPACE_SKIPPED.some((x) => x.group === type.group && (!x.resource || x.resource === type.resource))) continue
      insideLists.push({ cluster, group: type.group, version: type.version, resource: type.resource, namespace: inside, ...topo.narrowed(type) })
    }
    // The pods it hosts (a Node's): every pod in the cluster, matched by its `where` here.
    const hostLists: ListQuery[] = own?.hosts?.length ? [{ cluster, group: "", version: "v1", resource: "pods" }] : []
    const all = [...[...namespaces, ...(inside ? [inside] : [])].flatMap((namespace) => served.map((t) => ({ cluster, namespace, ...t }))), ...entryLists, ...labeledLists, ...childLists, ...targetLists, ...insideLists]
    // Each by its metadata alone where that's all the graph reads of it; a Node's pods whole, which its `hosts` match by spec.
    const slim = (q: ListQuery) => {
      const t = topo.types?.find((x) => x.group === q.group && x.resource === q.resource)
      return slimQuery(q, !!t && slimInTopology(t, topo.all, own))
    }
    return [...new Map([...all.map(slim), ...hostLists].map((q) => [queryKey(q), q])).values()]
  }, [current, own, topo, hidden, widget.children, cluster, home])
  const baseLists = useResourceLists(base)
  // The cluster it stands for (a portal Cluster's), whose Nodes are beneath it.
  const nodesIn = rendered(own?.nodesIn, current)
  const nodeList = useResourceList(nodesIn ? { cluster: nodesIn, group: "", version: "v1", resource: "nodes" } : null)
  // What may send it traffic (a Service's routes): of each type that names such an object as its backend, those in its namespace.
  const senderQueries = useMemo<ListQuery[]>(() => {
    const { namespace } = current.metadata
    if (!namespace) return []
    return homeTopo.all.flatMap((t) => {
      const type = t.namespaced && maySendTo(t.sendsTo, current.kind) && !hidden.has(t.kind) ? homeTopo.types?.find((x) => x.group === t.group && x.kind === t.kind) : undefined
      return type ? [{ cluster: home, group: type.group, version: type.version, resource: type.resource, namespace }] : []
    })
  }, [current, homeTopo, hidden, home])
  const senderLists = useResourceLists(senderQueries)
  // The types and namespaces read in full: what isn't in one of them isn't there.
  const read = new Set(base.flatMap((q, i) => (!q.labelSelector && baseLists[i]?.data && !baseLists[i].error ? [`${q.group}/${q.resource}/${q.namespace ?? ""}`] : [])))

  // The tree from what's listed: `wanted` is the Pods its objects say are theirs.
  const build = (objects: ClusterObject[]) => {
    const live = new Map<string, ClusterObject>()
    // What's above and the current object come whole: their rows in a list (by their metadata alone, maybe) don't replace them.
    const aboveHere = above.flatMap((a) => (a.object.$cluster === cluster ? [a.object] : []))
    for (const o of [...objects, ...aboveHere, ...(cluster === home ? [current] : [])]) live.set(keyOf(o), o)
    // What can be drawn beneath the current object: what's above it shows only the next one down.
    const aboveKeys = new Set(aboveHere.map(keyOf))
    const below = new Map([...live].filter(([k]) => !aboveKeys.has(k)))
    const uids = new Set([...below.values()].flatMap((o) => (o.metadata.uid ? [o.metadata.uid] : [])))
    const owned = new Map<string, ClusterObject[]>()
    const labeled = new Map<string, ClusterObject[]>()
    const named = new Map<string, ClusterObject[]>()
    const held = new Map<string, ClusterObject[]>()
    const push = (m: Map<string, ClusterObject[]>, k: string, o: ClusterObject) => m.set(k, [...(m.get(k) ?? []), o])
    // What an object names as beneath it (a Subscription its ClusterServiceVersion), unless that has an owner.
    const namedChildren = new Set<string>()
    for (const o of live.values()) {
      const from = topo.of(parseApiVersion(o.apiVersion).group, o.kind)
      for (const c of from?.children ?? []) {
        const name = c.named && !hidden.has(c.type.kind) && getPath(o, c.named)
        const child = typeof name === "string" && name ? live.get(keyFor(c.type.group, c.type.kind, c.type.namespaced ? o.metadata.namespace : undefined, name)) : undefined
        if (!child || upOf(child, topo.all)) continue
        push(named, keyOf(o), child)
        if (below.has(keyOf(o))) namedChildren.add(keyOf(child))
      }
    }
    for (const o of live.values()) {
      if (hidden.has(o.kind)) continue
      // By uid too, for live owners: a cluster-scoped one (a mirror pod's Node) isn't in its objects' namespace.
      for (const r of o.metadata.ownerReferences ?? []) {
        push(owned, r.uid, o)
        push(owned, keyFor(parseApiVersion(r.apiVersion).group, r.kind, o.metadata.namespace, r.name), o)
      }
      const up = o.metadata.ownerReferences?.length ? undefined : upOf(o, topo.all)
      if (up?.via === "labels") push(labeled, keyFor(up.group, up.kind, typeOf(up.group, up.kind)?.namespaced === false ? undefined : up.namespace, up.name), o)
      for (const p of parentsOf(o, topo.all)) push(p.child.holds ? held : named, p.key, o)
    }

    const wanted = new Map<string, ListQuery>()
    const seen = new Set<string>()
    // Siblings by kind, then as their type's view orders them (`order`), then by name.
    const sorted = new Map<string, { obj: ClusterObject; order: OrderBy[] }>()
    const bySiblingOrder = (a: GraphNode, b: GraphNode) => {
      const x = sorted.get(a.id)
      const y = sorted.get(b.id)
      return a.kind.localeCompare(b.kind) || (x && y && x.order === y.order ? compareBy(x.order)(x.obj, y.obj) : 0) || byKindThenName(a, b)
    }
    // `podsListed`: an object above already lists this one's pods (a Deployment's selector, its ReplicaSets'),
    // so its own selector would only be another watch of the same pods.
    // `traffic`: reached by the current object's traffic (an HTTPRoute's Service), so what it selects shows too.
    const node = (group: string, version: string | undefined, kind: string, namespace: string | undefined, name: string, obj?: ClusterObject, podsListed = false, traffic = false): GraphNode => {
      const key = keyFor(group, kind, namespace, name)
      const at = obj === current ? home : cluster
      const id = nodeId(at, key)
      seen.add(id)
      const t = typeOf(group, kind, at)
      const ref = t && { cluster: at, group, version: version ?? t.version, resource: t.resource, namespace, name }
      const spec = obj === current ? own : topo.of(group, kind)
      if (obj && spec?.order?.length) sorted.set(id, { obj, order: spec.order })
      const children: GraphNode[] = []
      const visit = (o: ClusterObject) => {
        const { group: g, version: v } = parseApiVersion(o.apiVersion)
        if (seen.has(nodeId(cluster, keyOf(o)))) return
        const n = node(g, v, o.kind, o.metadata.namespace, o.metadata.name, o, listed)
        // Of a cluster-scoped one's (a ClusterExternalSecret's), often named alike, the namespace tells which is which.
        if (!namespace && o.metadata.namespace && spec?.children.some((c) => c.type.group === g && c.type.kind === o.kind)) n.badges = [...(n.badges ?? []), { label: "Namespace", value: o.metadata.namespace }]
        children.push(n)
      }
      // One of its own that is nearer to another of its own (a Postgres cluster's backup, to its schedule) goes beneath that one.
      const nearer = (o: ClusterObject) => !!spec?.children.length && parentsOf(o, topo.all).some((p) => p.key !== key && !p.child.holds && isBeneath(p.of, spec) && below.has(p.key))
      let listed = podsListed
      if (!listed && obj && spec?.pods && namespace) {
        const labelSelector = rendered(spec.pods, obj)
        if (labelSelector) {
          const q = { cluster, group: "", version: "v1", resource: "pods", namespace, labelSelector }
          wanted.set(queryKey(q), q)
          listed = true
        }
      }
      // The steps it goes through (a workflow's), on its own topology: each the pod that runs it, so none is drawn again.
      const steps: GraphNode[] = []
      if (obj === current && spec?.steps) {
        const s = spec.steps
        const podOf = new Map((owned.get(current.metadata.uid ?? "") ?? owned.get(key) ?? []).flatMap((o) => (o.kind === "Pod" && getPath(o, s.by) ? [[String(getPath(o, s.by)), o] as const] : [])))
        steps.push(
          ...stepGraph(getPath(current, s.path), s, (step, at) => {
            const kind = String(getPath(at, s.kind) ?? "Step")
            const pod = podOf.get(step)
            const drawn = { kind, name: String(getPath(at, s.name) ?? step), icon: s.icons?.[kind] ?? iconForKind(kind), badges: badgesOf(s.badges, at) }
            if (!pod) return { ...drawn, id: `${id}/steps/${step}`, inert: true }
            seen.add(nodeId(cluster, keyOf(pod)))
            return { ...bare(pod), ...drawn }
          }),
        )
      }
      // What it lists: live where its namespace is listed, else as listed. Another's that are in a cluster
      // of their own (an application's of an ApplicationSet) are its own topology's to show.
      if (obj && spec?.resources && (obj === current || clusterAt(obj, spec.cluster, clusters) === cluster)) {
        for (const e of parseEntries(getPath(obj, spec.resources), spec.entries)) {
          const g = e.group ?? ""
          const ns = e.namespace || (typeOf(g, e.kind)?.namespaced ? namespace : undefined)
          const k = keyFor(g, e.kind, ns, e.name)
          if (hidden.has(e.kind) || seen.has(nodeId(cluster, k))) continue
          const o = live.get(k)
          if (o) visit(o)
          else children.push(node(g, e.version, e.kind, ns, e.name, undefined, listed))
          const n = children[children.length - 1]
          n.badges = [...(n.badges ?? []), ...viewBadges(e, spec.resourceBadges)]
        }
      }
      for (const o of (obj?.metadata.uid && owned.get(obj.metadata.uid)) || owned.get(key) || []) {
        if (nearer(o)) continue
        const { group: g, version: v } = parseApiVersion(o.apiVersion)
        // One not drawn beneath its owner (a Deployment's ReplicaSet): what it manages takes its place.
        if (topo.of(g, o.kind)?.skipped && !seen.has(nodeId(cluster, keyOf(o)))) children.push(...(node(g, v, o.kind, o.metadata.namespace, o.metadata.name, o, listed).children ?? []))
        else visit(o)
      }
      for (const o of labeled.get(key) ?? []) visit(o)
      for (const o of named.get(key) ?? []) if (!nearer(o)) visit(o)
      // What it keeps without managing (a storage location's backups), each by itself: its own topology has the rest.
      for (const o of obj === current ? (held.get(key) ?? []) : []) {
        if (seen.has(nodeId(cluster, keyOf(o)))) continue
        seen.add(nodeId(cluster, keyOf(o)))
        children.push({ ...bare(o), relation: "contains" })
      }
      // What it sends to without managing (a Service's pods): beneath it on its own topology only (and under
      // what its traffic reaches), where nothing else draws them; elsewhere they're under what manages them.
      const selects = obj && (obj === current || traffic) && spec?.selects && namespace ? rendered(spec.selects, obj) : undefined
      if (selects) {
        const q = { cluster, group: "", version: "v1", resource: "pods", namespace, labelSelector: selects }
        wanted.set(queryKey(q), q)
        for (const o of live.values()) {
          if (o.kind !== "Pod" || o.metadata.namespace !== namespace || !matchesLabelSelector(o.metadata.labels, selects) || seen.has(nodeId(cluster, keyOf(o)))) continue
          const { group: g, version: v } = parseApiVersion(o.apiVersion)
          children.push({ ...node(g, v, o.kind, namespace, o.metadata.name, o, true), relation: "selects" })
        }
      }
      // What it sends traffic to (an HTTPRoute's backends), labelled with the paths; one not there says so.
      // What a rule's traffic passes first (a Traefik route's middlewares) is between: each drawn once, the
      // rules whose chains start alike sharing it, the label on the edge from this object.
      const routed = (h: Hop, relation: "routes" | "scales" = "routes"): GraphNode => {
        const k = keyFor(h.group, h.kind, h.namespace, h.name)
        const o = live.get(k)
        const n = node(h.group, o ? parseApiVersion(o.apiVersion).version : undefined, h.kind, h.namespace, h.name, o, false, relation === "routes")
        const tt = typeOf(h.group, h.kind)
        const missing = !o && !!tt && read.has(`${tt.group}/${tt.resource}/${tt.namespaced ? (h.namespace ?? "") : ""}`)
        return { ...n, relation, ...(missing ? { badges: [{ label: "Status", value: "Not found", intent: "critical" as const }] } : {}) }
      }
      const hopNodes = new Map<string, GraphNode>()
      const labelsOf = new Map<GraphNode, string[]>()
      const label = (n: GraphNode, labels: string[]) => labelsOf.set(n, [...new Set([...(labelsOf.get(n) ?? []), ...labels])])
      for (const target of obj === current ? targetsOf(current, spec) : []) {
        let under = children
        let first = true
        for (const hop of target.through) {
          const k = keyFor(hop.group, hop.kind, hop.namespace, hop.name)
          let n = hopNodes.get(k)
          if (!n) {
            if (seen.has(nodeId(cluster, k))) continue
            n = routed(hop)
            hopNodes.set(k, n)
            under.push(n)
          }
          if (first) label(n, target.labels)
          first = false
          under = n.children ?? (n.children = [])
        }
        const k = keyFor(target.group, target.kind, target.namespace, target.name)
        if (seen.has(nodeId(cluster, k))) continue
        const n = routed(target)
        if (first) label(n, target.labels)
        under.push(n)
      }
      for (const [n, labels] of labelsOf) n.edgeLabel = labels.join(", ") || undefined
      for (const n of hopNodes.values()) n.children?.sort(byKindThenName)
      // The workload it scales, with all that manages: named by it, never owned.
      const scaled = obj === current ? scaledBy(current, spec) : undefined
      if (scaled && !seen.has(nodeId(cluster, keyFor(scaled.group, scaled.kind, scaled.namespace, scaled.name)))) children.push({ ...routed(scaled, "scales"), edgeLabel: "scales" })
      // What it holds (a Namespace's objects): those nothing beneath it manages, each with what it manages beneath.
      // An object managed from elsewhere (by a Kustomization in flux-system), or by what applied the namespace
      // itself (drawn above it), is one of them.
      const inside = obj === current ? rendered(spec?.contains, current) : undefined
      if (inside) {
        for (const o of live.values()) {
          if (o.metadata.namespace !== inside || hidden.has(o.kind)) continue
          if (namedChildren.has(keyOf(o))) continue
          const up = upOf(o, topo.all)
          if (up && ((up.uid && uids.has(up.uid)) || below.has(keyFor(up.group, up.kind, typeOf(up.group, up.kind)?.namespaced === false ? undefined : up.namespace, up.name)))) continue
          const { group: g, version: v } = parseApiVersion(o.apiVersion)
          if (!seen.has(nodeId(cluster, keyOf(o)))) children.push({ ...node(g, v, o.kind, o.metadata.namespace, o.metadata.name, o, listed), relation: "contains" })
        }
      }
      // The pods it hosts without managing them (a Node's), those nothing beneath it already drew.
      const hosts = obj === current ? renderedWhere(spec?.hosts, current) : undefined
      if (hosts) {
        for (const o of live.values()) {
          if (o.kind !== "Pod" || !matchesWhere(o, hosts) || seen.has(nodeId(cluster, keyOf(o)))) continue
          const { group: g, version: v } = parseApiVersion(o.apiVersion)
          children.push({ ...node(g, v, o.kind, o.metadata.namespace, o.metadata.name, o, true), relation: "contains" })
        }
      }
      // The Nodes of the cluster it stands for, each opening there.
      if (obj === current && nodesIn) {
        for (const n of nodeList.data?.items ?? []) {
          const ref = { cluster: nodesIn, group: "", version: "v1", resource: "nodes", name: n.metadata.name }
          children.push({ id: nodeId(nodesIn, keyOf(n)), kind: n.kind, name: n.metadata.name, icon: iconForKind(n.kind, ""), badges: liveBadge(n), href: hrefOf(ref), relation: "contains" })
        }
      }
      // Where each replaces the one before (a schedule's backups), the newest first, those past a few history.
      const place = new Map<string, number>()
      for (const c of spec?.children ?? []) {
        if (!c.newest) continue
        const began = (n: GraphNode) => {
          const o = live.get(n.id.slice(cluster.length + 1))
          const at = o && getPath(o, c.newest!)
          return Date.parse(typeof at === "string" ? at : (o?.metadata.creationTimestamp ?? "")) || 0
        }
        const runs = children.filter((n) => n.kind === c.type.kind).sort((a, b) => began(b) - began(a) || byKindThenName(a, b))
        runs.forEach((n, i) => {
          place.set(n.id, i)
          if (i >= NEWEST_SHOWN) n.history = true
        })
      }
      const inOrder = (a: GraphNode, b: GraphNode) => (a.kind === b.kind && place.has(a.id) && place.has(b.id) ? place.get(a.id)! - place.get(b.id)! : bySiblingOrder(a, b))
      const history = !!obj && !!spec?.history?.length && matchesWhere(obj, spec.history)
      const finished = !!obj && !!spec?.finished?.length && matchesWhere(obj, spec.finished)
      return { id, kind, name, icon: iconForKind(kind, group), badges: obj ? [...liveBadge(obj), ...viewBadges(obj, spec?.badges)] : [], href: hrefOf(ref), children: [...steps, ...children.sort(inOrder)], history, finished }
    }
    // One by itself, as listed: what is beneath it is its own topology's to show.
    const bare = (o: ClusterObject, known?: ObjectRef): GraphNode => {
      const p = parseApiVersion(o.apiVersion)
      const t = known ? undefined : typeOf(p.group, o.kind, o.$cluster)
      const ref = known ?? (t && { cluster: o.$cluster, group: p.group, version: p.version, resource: t.resource, namespace: o.metadata.namespace, name: o.metadata.name })
      return { id: nodeId(o.$cluster, keyOf(o)), kind: o.kind, name: o.metadata.name, icon: iconForKind(o.kind, p.group), badges: liveBadge(o), href: hrefOf(ref) }
    }
    // What's above, each with only the next beneath: what else they manage is their own topology.
    for (const { object } of above) seen.add(nodeId(object.$cluster, keyOf(object)))
    const { group, version } = parseApiVersion(current.apiVersion)
    let root = node(group, version, current.kind, current.metadata.namespace, current.metadata.name, current)
    for (const a of [...above].reverse()) root = { ...bare(a.object, a.ref), children: [root] }
    return { root, wanted }
  }

  const first = useMemo(
    () => build(baseLists.flatMap((l) => l.data?.items ?? [])),
    // `baseLists` changes identity every render; its data only when a list refetches with changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseLists.map((l) => l.dataUpdatedAt).join(), nodeList.dataUpdatedAt, current, above, own, topo, hidden, read.size, clusters.length],
  )
  // A list per selector is a watch per selector, and none is shared: past a few in a namespace, its pods
  // are listed once instead (as its Pods screen lists them, which shares that list), matched by owner here.
  const podQueries = useMemo(() => {
    // A namespace whose pods are listed whole already (a Namespace's topology) needs no selector there.
    const listedWhole = new Set(base.flatMap((q) => (isPods(q) && !q.labelSelector ? [q.namespace] : [])))
    const wanted = [...first.wanted.values()].filter((q) => !listedWhole.has(q.namespace))
    const whole = new Set<string>()
    const perNamespace = new Map<string, number>()
    for (const q of wanted) perNamespace.set(q.namespace!, (perNamespace.get(q.namespace!) ?? 0) + 1)
    for (const [ns, n] of perNamespace) if (n >= MERGE_SELECTORS_AT) whole.add(ns)
    // By their metadata and cells: owners, labels and status are all the graph reads of a pod.
    const pods = topo.types?.find(isPods)
    const slim = !!pods && slimInTopology(pods, topo.all, own)
    return [
      ...[...whole].map((namespace) => ({ cluster, group: "", version: "v1", resource: "pods", namespace })),
      ...wanted.filter((q) => !whole.has(q.namespace!)),
    ].map((q) => slimQuery(q, slim))
  }, [first, base, cluster, topo])
  const podLists = useResourceLists(podQueries)
  const lists = [...baseLists, ...podLists]
  const { root } = useMemo(
    () => (podQueries.length ? build(lists.flatMap((l) => l.data?.items ?? [])) : first),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [first, podQueries, podLists.map((l) => l.dataUpdatedAt).join()],
  )

  const senders = useMemo(() => {
    const drawn = new Set<string>()
    const walk = (n: GraphNode) => {
      drawn.add(n.id)
      n.children?.forEach(walk)
    }
    walk(root)
    return senderLists
      .flatMap((l) => l.data?.items ?? [])
      .flatMap((o): GraphNode[] => {
        const { group, version } = parseApiVersion(o.apiVersion)
        const id = nodeId(home, keyOf(o))
        const target = drawn.has(id) ? undefined : targetsOf(o, homeTopo.of(group, o.kind)).find((t) => keyFor(t.group, t.kind, t.namespace, t.name) === keyOf(current))
        const type = homeTopo.types?.find((t) => t.group === group && t.kind === o.kind)
        if (!target || !type) return []
        const { namespace, name } = o.metadata
        return [{ id, kind: o.kind, name, icon: iconForKind(o.kind, group), badges: liveBadge(o), href: hrefOf({ cluster: home, group, version, resource: type.resource, namespace, name }), relation: "sends", edgeLabel: target.labels.join(", ") || undefined }]
      })
      .sort(byKindThenName)
    // `senderLists` changes identity every render; its data only when a list refetches with changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [senderLists.map((l) => l.dataUpdatedAt).join(), root, current, homeTopo, home])

  // An unreachable cluster fails every list the same way; say it once. In the namespace it holds, a type the
  // user may not list is one they don't see, not a gap: it's listed only because the cluster serves it.
  const holds = rendered(own?.contains, current)
  const allQueries = [...base, ...podQueries]
  const failures = [
    ...new Set([
      ...lists.flatMap((l, i) => {
        const optional = !!holds && allQueries[i]?.namespace === holds
        const errs = [...(l.error ? [{ status: (l.error as ApiError).status, message: (l.error as Error).message }] : []), ...(l.data?.errors ?? [])]
        return errs.filter((e) => !(optional && e.status === 403)).map((e) => e.message)
      }),
      // Nor is a type that might send it traffic, which the user may not list.
      ...senderLists.flatMap((l) => [...(l.error ? [{ status: (l.error as ApiError).status, message: (l.error as Error).message }] : []), ...(l.data?.errors ?? [])].filter((e) => e.status !== 403).map((e) => e.message)),
      // Where nothing could be asked what it serves (an unreachable destination, or one not registered here), nothing was listed.
      ...(topo.error ? [topo.error.message] : []),
      // The Nodes are another cluster's: say which.
      ...(nodeList.error ? [`${nodesIn}: ${(nodeList.error as Error).message}`] : []),
    ]),
  ]

  const loading = lists.some((l) => l.isPending) || senderLists.some((l) => l.isPending) || (!!nodesIn && nodeList.isPending)
  const currentId = nodeId(home, keyOf(current))
  // A node switches to its object, on this tab, the node where it was clicked: so the graph is walked
  // object by object, its parent's node a level up. Inside the details panel nodes are plain links.
  const onOpen = panel.inPanel
    ? undefined
    : (n: GraphNode, at: ScreenPoint) => {
        if (n.id !== currentId && n.href) navigate(n.href, { state: { topology: { anchor: at } satisfies TopologyMove } })
      }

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
        <ResourceGraph ref={graphRef} root={root} senders={senders} currentId={currentId} anchor={anchor} onOpen={onOpen} style={widget.fill ? { height: toBottom } : { maxHeight: toBottom ?? 420 }} />
        {unread && (
          <p className="text-xs text-muted-foreground">
            {current.kind} {current.metadata.name} {unread.via === "owner" ? "is owned by" : unread.via === "labels" ? "is managed, as its labels say, by" : unread.via === "annotation" ? "is managed, as its annotations say, by" : "names"}{" "}
            <span className="font-mono">
              {unread.kind} {unread.name}
            </span>
            , which could not be read.
          </p>
        )}
        {/* Only once all is read: until then it isn't known, and it would come and go under the graph. */}
        {!loading && !above.length && !senders.length && !root.children?.length && !unread && (
          <p className="text-xs text-muted-foreground">{widget.emptyText ?? (own?.contains || own?.hosts?.length || own?.nodesIn || (own?.children.length && own.children.every((c) => c.holds)) ? `${current.kind} ${current.metadata.name} holds nothing.` : `Nothing manages ${current.kind} ${current.metadata.name}, and it ${own?.pods ? "runs no pods" : "manages nothing"}.`)}</p>
        )}
      </div>
    </WidgetFrame>
  )
}
