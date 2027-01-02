import { ExternalLink, LayoutTemplate, Save, Undo2 } from "lucide-react"
import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import { Link, useNavigate } from "react-router"
import { toast } from "sonner"
import { metadataOnly } from "@/api/client"
import { useAccess, useCan, useDiscovery, useResource, useUpdateResource } from "@/api/hooks"
import { useFleetDiscovery, useView } from "@/api/idpHooks"
import { type Column, IDP_GROUP, onTheHub, type Cluster, type DetailTab, type Page, type Form, type RelatedObject, type View, type Widget } from "@/api/idp"
import { wholeRef, type ClusterObject, type ObjectRef, type ResourceType } from "@/api/types"
import { Age } from "@/components/atoms/Age"
import { BuiltInBadge } from "@/components/atoms/BuiltInBadge"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { CopyButton } from "@/components/atoms/CopyButton"
import { ConditionsTable } from "@/components/molecules/ConditionsTable"
import { CARD_TITLED, CardEdgeContext } from "@/components/molecules/cardEdge"
import { TableCount, TableCountProvider, useTableCount } from "@/components/molecules/tableCount"
import { ErrorState } from "@/components/molecules/ErrorState"
import { KeyValueList } from "@/components/molecules/KeyValueList"
import { SecretModeToggle } from "@/components/molecules/SecretModeToggle"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { useObjectDraft } from "@/hooks/use-object-draft"
import { useCarriedOpen } from "@/lib/carriedOpen"
import { can } from "@/lib/access"
import { displayStatus, isBuiltIn, parseApiVersion } from "@/lib/k8s"
import { isSecret } from "@/lib/path"
import { paths } from "@/lib/routing"
import { cn } from "@/lib/utils"
import { CellValue, columnText } from "./CellValue"
import { ClusterResources } from "./ClusterResources"
import { EventsPanel } from "./EventsPanel"
import { ObjectStatus } from "./ObjectStatus"
import { ToggleCell } from "./ToggleCell"
import { LogsPanel, PodSetLogsPanel } from "./LogsPanel"
import { MonitoringMenuItem, MonitoringSetupDialog } from "./MonitoringSetupDialog"
import { PodUsage } from "./PodUsage"
import { TerminalMenuItem, useTerminal } from "./TerminalMenuItem"
import { keyLabel, ResourceActions, type MoreAction } from "./ResourceActions"
import { FormRunner } from "./FormRunner"
import { ResourceTable } from "./ResourceTable"
import { useClusterEnvironments } from "./useClusterEnvironments"
import { useNamespacePods, usePodSets, type PodSets } from "./usePodSets"
import { readsNewest, useNewest } from "./useNewest"
import { useRelated } from "./useRelated"
import { DrillProvider } from "./widgets/drill"
import { useFillHeight } from "@/hooks/use-fill-height"
import { TOPOLOGY_TAB_ID } from "./widgets/OwnershipTopology"
import { PageCanvas } from "./widgets/PageCanvas"

const NO_PODS: PodSets = { applies: false, loading: false, error: undefined, groups: [] }
const STUDIO_KEY = "s"
const PAGE_KEY = "p"
const TERMINAL_KEY = "t"

/**
 * An object's actions, on its page: `ResourceActions`' Edit and menu, with
 * what this object offers on top, each with its key: a Page's or a
 * View's Studio (S), else that of its type's view for those with the
 * Studio, a Page's page (P), a cluster's monitoring, a shell in what it runs (T); and
 * `ResourceActions`' own port forward, run locally.
 */
function DetailActions({
  objRef,
  obj,
  namespaced,
  view,
  terminal,
  keysWithin,
  onDeleted,
}: {
  objRef: ObjectRef
  obj: ClusterObject
  namespaced: boolean
  /** Its type's view, whose actions it offers. */
  view: View | undefined
  /** The pods to open a shell in, when the object runs any. */
  terminal?: PodSets
  keysWithin: RefObject<HTMLDivElement | null>
  onDeleted: () => void
}) {
  const navigate = useNavigate()
  const [monitoring, setMonitoring] = useState(false)
  const shell = useTerminal(terminal ?? NO_PODS)
  const access = useAccess()
  const isPage = objRef.group === IDP_GROUP && obj.kind === "Page"
  // What the Studio edits here: the view itself, else the one this object is shown by.
  const studioView = objRef.group === IDP_GROUP && obj.kind === "View" ? obj.metadata.name : access?.studio ? view?.metadata.name : undefined
  // A Form has a builder of its own, as a Page has: that, not its type's view.
  const isForm = objRef.group === IDP_GROUP && obj.kind === "Form"
  // A registered cluster's monitoring; the hub's built-in stand-in has none to set up.
  const isCluster = objRef.group === IDP_GROUP && obj.kind === "Cluster" && obj.$builtIn !== "original"
  const more: MoreAction[] = [
    ...(isPage
      ? [
          {
            node: (
              <DropdownMenuItem asChild>
                <Link to={paths.studio(obj.metadata.name)}>
                  <LayoutTemplate /> Open in Studio <DropdownMenuShortcut>{keyLabel(STUDIO_KEY)}</DropdownMenuShortcut>
                </Link>
              </DropdownMenuItem>
            ),
            shortcut: { key: STUDIO_KEY, run: () => navigate(paths.studio(obj.metadata.name)) },
          },
          {
            node: (
              <DropdownMenuItem asChild>
                <Link to={paths.page(obj.metadata.name)}>
                  <ExternalLink /> View page <DropdownMenuShortcut>{keyLabel(PAGE_KEY)}</DropdownMenuShortcut>
                </Link>
              </DropdownMenuItem>
            ),
            shortcut: { key: PAGE_KEY, run: () => navigate(paths.page(obj.metadata.name)) },
          },
        ]
      : []),
    ...(isForm
      ? [
          {
            node: (
              <DropdownMenuItem asChild>
                <Link to={paths.studioForm(obj.metadata.name)}>
                  <LayoutTemplate /> Open in Studio <DropdownMenuShortcut>{keyLabel(STUDIO_KEY)}</DropdownMenuShortcut>
                </Link>
              </DropdownMenuItem>
            ),
            shortcut: { key: STUDIO_KEY, run: () => navigate(paths.studioForm(obj.metadata.name)) },
          },
        ]
      : []),
    ...(studioView && !isPage && !isForm
      ? [
          {
            node: (
              <DropdownMenuItem asChild>
                <Link to={paths.studioView(studioView)}>
                  <LayoutTemplate /> Open in Studio <DropdownMenuShortcut>{keyLabel(STUDIO_KEY)}</DropdownMenuShortcut>
                </Link>
              </DropdownMenuItem>
            ),
            shortcut: { key: STUDIO_KEY, run: () => navigate(paths.studioView(studioView)) },
          },
        ]
      : []),
    ...(isCluster ? [{ node: <MonitoringMenuItem cluster={obj as ClusterObject<Cluster>} onSelect={() => setMonitoring(true)} /> }] : []),
    ...(terminal
      ? [{ node: <TerminalMenuItem sets={terminal} shortcut={keyLabel(TERMINAL_KEY)} />, shortcut: { key: TERMINAL_KEY, run: shell.openFirst, enabled: !!shell.first } }]
      : []),
  ]
  return (
    <>
      <ResourceActions variant="buttons" target={{ ...objRef, namespaced }} obj={obj} actions={view?.spec.actions} more={more} keysWithin={keysWithin} onDeleted={onDeleted} />
      {isCluster && <MonitoringSetupDialog cluster={obj as ClusterObject<Cluster>} open={monitoring} onOpenChange={setMonitoring} />}
    </>
  )
}

/**
 * The object as YAML. One the screen has by its metadata alone (a Secret) is
 * fetched and watched whole here, only while this tab is open: one of the two
 * places a Secret's values are read (`WHOLE`), the other an edit. It shows
 * those values decoded, all in one text, or the manifest.
 */
function YamlTab({ objRef, obj, namespaced }: { objRef: ObjectRef; obj: ClusterObject; namespaced: boolean }) {
  const partial = metadataOnly(objRef)
  const whole = useResource(partial ? wholeRef(objRef) : null)
  if (!partial) return <LiveYaml objRef={objRef} obj={obj} namespaced={namespaced} />
  if (whole.isPending) return <Skeleton className="h-[560px]" />
  if (whole.isError) return <ErrorState error={whole.error} />
  return <LiveYaml objRef={objRef} obj={whole.data} namespaced={namespaced} />
}

function LiveYaml({ objRef, obj, namespaced }: { objRef: ObjectRef; obj: ClusterObject; namespaced: boolean }) {
  // Saving a built-in creates the hub's customized copy of it.
  const builtIn = isBuiltIn(obj)
  const canUpdate = useCan(builtIn ? "create" : "update", { cluster: objRef.cluster, group: objRef.group, resource: objRef.resource, namespace: objRef.namespace, namespaced })
  const update = useUpdateResource()
  // Follows the live object until the user starts editing.
  const draft = useObjectDraft(obj)
  const { dirty } = draft

  const save = () => {
    if (!draft.parsed) return
    update.mutate(
      { cluster: objRef.cluster, object: draft.parsed },
      {
        onSuccess: (result) => {
          draft.saved(result)
          toast.success(`Saved ${obj.kind} ${obj.metadata.name}`)
        },
      },
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        {canUpdate ? (
          <>
            <Button size="sm" onClick={save} disabled={!dirty || !draft.parsed || update.isPending}>
              <Save /> {update.isPending ? "Saving…" : "Save"}
            </Button>
            <Button size="sm" variant="outline" disabled={!dirty} onClick={() => (draft.reset(), update.reset())}>
              <Undo2 /> Discard
            </Button>
            <span className="text-xs text-muted-foreground">
              {dirty ? "Unsaved changes — the live object is no longer followed." : "Following the live object."}
              {builtIn && ` Built in: saving makes a customized copy ${onTheHub()}.`}
            </span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">
            {builtIn ? `Read-only: customizing a built-in saves a copy ${onTheHub()}, which your access policies don't allow.` : "Read-only: your access policies don't allow updating this object."}
          </span>
        )}
      </div>
      {isSecret(obj) && <SecretModeToggle mode={draft.mode} onChange={draft.show} editable={canUpdate} disabled={!draft.parsed} />}
      {draft.error && (
        <Alert variant="destructive">
          <AlertDescription className="font-mono text-xs">{draft.error}</AlertDescription>
        </Alert>
      )}
      {update.isError && (
        <Alert variant="destructive">
          <AlertDescription className="font-mono text-xs break-words">{(update.error as Error).message}</AlertDescription>
        </Alert>
      )}
      <YamlEditor key={draft.mode} value={draft.text} onChange={canUpdate ? draft.edit : undefined} height="560px" />
    </div>
  )
}

/** The Overview's cluster and namespace open what they name, as a table's links do. */
const OVERVIEW_LINK = "font-medium text-foreground underline-offset-4 hover:text-primary hover:underline"

function OverviewTab({ obj: own, view, objRef }: { obj: ClusterObject; view: View | undefined; objRef: ObjectRef }) {
  // With what the view reads beside it (the workload a ScaledObject scales).
  const related = useRelated(own, view?.spec.related)
  const envs = useClusterEnvironments()
  const summary = view?.spec.summary ?? []
  // And with the newest of what names it, as its row in a list has.
  const alone = useMemo(() => [related], [related])
  const obj = useNewest(alone, { cluster: own.$cluster, namespace: own.metadata.namespace }, readsNewest(summary) ? view?.spec.newest : undefined)![0]
  const context = useMemo(() => ({ object: obj }), [obj])
  const access = useAccess()
  const target = { ...objRef, namespaced: !!own.metadata.namespace }
  const mayPatch = can(access, "patch", target)
  // A yes or no its actions turn over is changed here too, as in a table.
  const valueOf = (c: Column) => {
    const toggles = c.format === "boolean" && mayPatch ? (view?.spec.actions ?? []).filter((a) => a.toggles === c.header) : []
    return toggles.length ? <ToggleCell header={c.header} value={columnText(c, obj)} obj={own} target={target} actions={toggles} /> : <CellValue column={c} obj={obj} type={objRef} />
  }
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2 rounded-xl border bg-card px-4 py-3">
        <h3 className="text-sm font-semibold">Summary</h3>
        <KeyValueList
          dense
          truncate
          items={[
            ...summary.filter((c) => !c.hideWhenEmpty || columnText(c, obj)).map((c) => ({ label: c.header, value: valueOf(c) })),
            ...(summary.length || !displayStatus(obj) ? [] : [{ label: "Status", value: <ObjectStatus value={displayStatus(obj)!} obj={obj} objRef={objRef} /> }]),
            {
              label: "Cluster",
              value: (
                <Link to={paths.explore(obj.$cluster)} className={OVERVIEW_LINK}>
                  <ClusterBadge name={obj.$cluster} environment={envs[obj.$cluster]} />
                </Link>
              ),
            },
            ...(obj.metadata.namespace
              ? [
                  {
                    label: "Namespace",
                    value: (
                      <Link to={paths.object({ cluster: obj.$cluster, group: "", version: "v1", resource: "namespaces", name: obj.metadata.namespace })} className={cn(OVERVIEW_LINK, "font-mono text-xs")}>
                        {obj.metadata.namespace}
                      </Link>
                    ),
                  },
                ]
              : []),
            { label: "API version", value: <span className="font-mono text-xs">{obj.apiVersion}</span> },
            { label: "Created", value: <Age timestamp={obj.metadata.creationTimestamp} /> },
            { label: "UID", value: <span className="font-mono text-xs text-muted-foreground">{obj.metadata.uid}</span> },
            { label: "Resource version", value: <span className="font-mono text-xs">{obj.metadata.resourceVersion}</span> },
            ...(obj.metadata.generation !== undefined ? [{ label: "Generation", value: obj.metadata.generation }] : []),
          ]}
        />
      </section>
      {/* The view's own (a Node's pods). */}
      {!!view?.spec.overview?.length && <PageCanvas widgets={view.spec.overview} context={context} />}
    </div>
  )
}

/** The object's conditions, how many beside the title as a card's table has them. */
function ConditionsSection({ conditions }: { conditions: Parameters<typeof ConditionsTable>[0]["conditions"] }) {
  const { count, report } = useTableCount()
  return (
    // The table runs to the card's edges, under its title, as a Page's card's does.
    <section className="flex flex-col gap-3 rounded-xl border bg-card pt-3">
      <h3 className="flex items-baseline gap-1.5 px-4 text-sm font-semibold">
        Conditions
        <TableCount count={count} />
      </h3>
      <TableCountProvider value={report}>
        <CardEdgeContext.Provider value={CARD_TITLED}>
          <ConditionsTable conditions={conditions} />
        </CardEdgeContext.Provider>
      </TableCountProvider>
    </section>
  )
}

/** What every object has beside its spec: its conditions, where it has some, over its labels and annotations. */
function MetadataTab({ obj }: { obj: ClusterObject }) {
  return (
    <div className="flex flex-col gap-4">
      {/* Some have no type (a ClusterServiceVersion's, the phases it went through): no conditions, which its view shows as what they are. */}
      {Array.isArray(obj.status?.conditions) && (!obj.status.conditions.length || obj.status.conditions.some((c: { type?: string }) => c.type)) && (
        <ConditionsSection conditions={obj.status.conditions} />
      )}
      <ViewTab tab={METADATA_TAB} obj={obj} />
    </div>
  )
}

/** A map of the object's as a table of its keys and values. */
const keyValues = (id: string, title: string, rows: string): Widget => ({
  id,
  type: "detail",
  title,
  colSpan: 6,
  source: "{{object}}",
  rows,
  search: true,
  fields: [
    { header: "Key", path: "key", format: "mono" },
    { header: "Value", path: "value", format: "mono" },
  ],
})

/**
 * Every object's labels and annotations: a detail tab as a View's are,
 * drawn by the same widgets, but the app's own, which no view changes.
 */
const METADATA_TAB: DetailTab = {
  id: "metadata",
  label: "Metadata",
  widgets: [keyValues("labels", "Labels", "metadata.labels"), keyValues("annotations", "Annotations", "metadata.annotations")],
}

/**
 * Every object's topology (but the portal's own): what manages it, one level up, and
 * everything it manages in turn, as Views' `topology` relate them.
 * The app's own, as Metadata is; a view's tab of the same id replaces it.
 */
export const TOPOLOGY_TAB: DetailTab = {
  id: TOPOLOGY_TAB_ID,
  label: "Topology",
  widgets: [
    {
      id: "owners",
      type: "tree",
      owners: true,
      fill: true,
      colSpan: 12,
      description: "What manages it, one level up, and everything it manages in turn. Click an object to switch to it.",
      source: "{{object}}",
    },
  ],
}

/** A View applied to its target type across the fleet. */
function ViewPreview({ view }: { view: View }) {
  const { group, resource } = view.spec.target
  const discovery = useFleetDiscovery("*", group)
  const version = discovery.data?.find((t) => t.group === group && t.resource === resource)?.version
  if (!version) return <Skeleton className="h-40" />
  return <ResourceTable query={{ cluster: "*", group, version, resource }} columns={view.spec.columns} actions="all" allowDelete={false} allowEdit={false} />
}

/** A View's own detail tab: its widgets, bound to the object as `{{object}}`. */
function ViewTab({ tab, obj: own, related }: { tab: DetailTab; obj: ClusterObject; related?: RelatedObject[] }) {
  const obj = useRelated(own, related)
  const context = useMemo(() => ({ object: obj }), [obj])
  return <PageCanvas widgets={tab.widgets ?? []} context={context} />
}

/**
 * Tabs before Overview: those the type's View defines, and for the
 * IDP's own resources a preview of what they define.
 */
function extensionTabs(obj: ClusterObject, isIdp: boolean, view: View | undefined, types: ResourceType[] | undefined): { id: string; label: string; content: ReactNode; placement?: DetailTab["placement"] }[] {
  // A view's Topology takes the place of every object's, under the same id: so `?tab=topology`, which its graph's nodes open, is it.
  // One about a tool only where its cluster runs it.
  const served = (view?.spec.tabs ?? []).filter((t) => (t.requires ?? []).every((r) => types?.some((x) => x.group === r.group && x.resource === r.resource)))
  const own = served.map((t) => ({ id: t.id === TOPOLOGY_TAB.id ? t.id : `view:${t.id}`, label: t.label, content: <ViewTab tab={t} obj={obj} related={view?.spec.related} />, placement: t.placement }))
  return isIdp ? [...idpTabs(obj), ...own] : own
}

function idpTabs(obj: ClusterObject): { id: string; label: string; content: ReactNode }[] {
  switch (obj.kind) {
    case "Page":
      return [{ id: "preview", label: "Preview", content: <PageCanvas widgets={(obj as unknown as Page).spec.widgets ?? []} /> }]
    case "Form":
      return [{ id: "preview", label: "Preview", content: <FormRunner form={obj as unknown as Form} preview /> }]
    case "Cluster":
      return [{ id: "resources", label: "Resources", content: <ClusterResources cluster={obj.metadata.name} /> }]
    case "View": {
      const v = obj as unknown as View
      return [{ id: "preview", label: "Preview", content: <ViewPreview view={v} /> }]
    }
    default:
      return []
  }
}

/**
 * One line of what an object is and where, in its icon's card: the value cut
 * short when it doesn't fit, and a button to copy all of it while the line is
 * hovered (its room kept, so nothing moves). No tooltip: there's no room for
 * one beside the card.
 */
function WhereRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="group contents">
      <dt className="opacity-70">{label}</dt>
      {/* The button right after the text, however long it is, not lined up at the end of the longest. */}
      <dd className="flex min-w-0 items-center">
        <span className={cn("truncate", mono && "font-mono")}>{value}</span>
        <CopyButton text={value} className="-my-1 ml-0.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" />
      </dd>
    </div>
  )
}

/** The object on its way: its header, tabs and card where they will be. `fill`: a card down to the bottom of the screen, as the Topology's. */
function DetailSkeleton({ fill }: { fill: boolean }) {
  const [ref, toBottom] = useFillHeight<HTMLDivElement>()
  return (
    <div className="flex flex-col gap-5">
      {/* The Kind, the name and the status, as tall as the header's lines. */}
      <div className="flex h-17 items-start gap-4">
        <Skeleton className="size-11 rounded-xl" />
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-5 w-24 rounded-full" />
        </div>
      </div>
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-96 rounded-lg" />
        {fill ? <div ref={ref} className="rounded-xl border bg-card" style={{ height: toBottom }} /> : <Skeleton className="h-64 rounded-xl" />}
      </div>
    </div>
  )
}

/** Everything about one object, in any cluster: overview, topology, YAML, events, logs. */
/**
 * `onDeleted` replaces the default of navigating back to the list, e.g. to close a sheet.
 * `tab`/`onTabChange` hand the open tab to the caller, so a panel can keep it while
 * stepping through a list; `linkTitle` makes the name a link to this object's own page,
 * or to the one given (the object under a Page). Its header is the same on a screen and in
 * the details panel: the Kind over the name, and where it is (the cluster, the namespace)
 * and its apiVersion in its icon's tooltip.
 */
export function ResourceDetail({
  objRef,
  onDeleted,
  linkTitle,
  tab,
  onTabChange,
}: {
  objRef: ObjectRef
  onDeleted?: () => void
  linkTitle?: boolean | string
  tab?: string
  onTabChange?: (tab: string) => void
}) {
  const navigate = useNavigate()
  const [ownTab, setOwnTab] = useState<string>()
  // The object's keys work with the focus in here too, even inside the details panel.
  const root = useRef<HTMLDivElement>(null)
  const q = useResource(objRef)
  const discovery = useDiscovery(objRef.cluster)
  const type = discovery.data?.find((t) => t.group === objRef.group && t.resource === objRef.resource)
  const view = useView(objRef.group, objRef.resource)
  const podSets = usePodSets(q.data, view?.spec.topology)
  const namespacePods = useNamespacePods(q.data)
  // What it is and where, on hover, stays open while ↑/↓ step to the next object.
  const typeTip = useCarriedOpen("object-type")

  if (q.isPending) return <DetailSkeleton fill={(tab ?? ownTab) === TOPOLOGY_TAB.id} />
  if (q.isError) return <ErrorState error={q.error} action={<Button variant="outline" size="sm" asChild><Link to={paths.list(objRef)}>Back to {objRef.resource}</Link></Button>} />

  const obj = q.data
  const isIdp = objRef.group === IDP_GROUP
  const extra = extensionTabs(obj, isIdp, view, discovery.data)
  // Cluster-scoped objects too (a ClusterRole Flux applied has its Kustomization above); not the portal's
  // own, on a hub or the local store, which serves none of what a tree lists, unless their view says what
  // they relate to (a Cluster's Nodes).
  const hasTopology = (!isIdp || !!view?.spec.topology) && !view?.spec.tabs?.some((t) => t.id === TOPOLOGY_TAB.id)
  // A pod's own logs, or those of the pods it stands for (a workload, a Service, a resource that runs pods).
  const hasLogs = obj.kind === "Pod" || podSets.applies
  // The pods behind the Logs tab, also for a shell in one of them.
  const podsOf: PodSets = obj.kind === "Pod" ? { applies: true, loading: false, error: undefined, groups: [{ key: obj.metadata.uid ?? obj.metadata.name, kind: "Pod", name: obj.metadata.name, pods: [obj] }] } : podSets
  // A tab kept from another object may not exist on this one (Logs, Preview, Topology).
  // The view's tabs go before Overview, or after it (`placement: afterOverview`, such as Metrics).
  // Topology is right after Overview on every object, the view's own (`topology`) wherever it placed it.
  const viewTopology = extra.find((t) => t.id === TOPOLOGY_TAB.id)
  const topology = viewTopology ?? (hasTopology ? { id: TOPOLOGY_TAB.id, label: TOPOLOGY_TAB.label } : undefined)
  const first = extra.filter((t) => t !== viewTopology && t.placement !== "afterOverview")
  const after = extra.filter((t) => t !== viewTopology && t.placement === "afterOverview")
  const tabIds = [...first.map((t) => t.id), "overview", ...(topology ? [topology.id] : []), "metadata", ...after.map((t) => t.id), "yaml", "events", ...(hasLogs ? ["logs"] : [])]
  const wanted = tab ?? ownTab
  const selectedTab = wanted && tabIds.includes(wanted) ? wanted : (first[0]?.id ?? "overview")
  // Edit, and everything else this object offers behind its chevron.
  const actions = (
    <DetailActions
      objRef={objRef}
      obj={obj}
      namespaced={type?.namespaced ?? !!objRef.namespace}
      view={view}
      terminal={hasLogs ? podsOf : undefined}
      keysWithin={root}
      onDeleted={onDeleted ?? (() => navigate(paths.list(objRef, objRef.namespace || undefined)))}
    />
  )

  return (
    // Tables in its tabs link to objects' own pages, not under a Page this detail is shown on.
    <DrillProvider page={undefined}>
    <div ref={root} className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start gap-4">
        {/* What it is and where, on hover: the top bar or the list behind the panel says where. */}
        {/* A card, not a tooltip: a value cut short shows all of it on hover, to copy, in a tooltip of its own. */}
        <HoverCard openDelay={0} closeDelay={100} open={typeTip.open} onOpenChange={typeTip.onOpenChange}>
          <HoverCardTrigger asChild>
            <div
              tabIndex={0}
              aria-label={`${obj.kind} ${obj.metadata.name}`}
              className="flex size-11 shrink-0 items-center justify-center rounded-xl border bg-muted/50 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <DynamicIcon name={view?.spec.icon ?? iconForKind(obj.kind, parseApiVersion(obj.apiVersion).group)} className="size-5" />
            </div>
          </HoverCardTrigger>
          <HoverCardContent
            side="bottom"
            align="start"
            className={cn("w-fit max-w-[min(32rem,calc(var(--screen-vw)-2rem))] rounded-md px-3 py-1.5 text-xs", typeTip.carried && "data-open:animate-none")}
          >
            <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5">
              <WhereRow label="Cluster" value={obj.$cluster} mono />
              <WhereRow label="Kind" value={obj.kind} />
              <WhereRow label="API version" value={obj.apiVersion} mono />
              {obj.metadata.namespace && <WhereRow label="Namespace" value={obj.metadata.namespace} mono />}
            </dl>
          </HoverCardContent>
        </HoverCard>
        {/* Wide enough to read the name before the actions give way to their own row. */}
        <div className="min-w-48 flex-1">
          <p className="text-xs text-muted-foreground">{obj.kind}</p>
          <h1 className="truncate text-xl font-semibold tracking-tight select-text">
            {linkTitle ? (
              <Link
                to={typeof linkTitle === "string" ? linkTitle : paths.object(objRef)}
                title={`Open ${obj.metadata.name} as a page`}
                className="rounded-sm hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                {obj.metadata.name}
              </Link>
            ) : (
              obj.metadata.name
            )}
          </h1>
          {/* As tall with nothing in it, so what is under it stays put as usage comes and from one object to the next. */}
          <div className="mt-1 flex min-h-5 flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {/* A type with no status (a ConfigMap) shows none, not a dash. */}
            {displayStatus(obj) && <ObjectStatus value={displayStatus(obj)!} obj={obj} objRef={objRef} />}
            <BuiltInBadge obj={obj} />
            {hasLogs && <PodUsage sets={podsOf.groups} pod={obj.kind === "Pod"} />}
            {namespacePods.length > 0 && <PodUsage sets={namespacePods} />}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">{actions}</div>
      </header>
      <Tabs value={selectedTab} onValueChange={onTabChange ?? setOwnTab} className="gap-4">
        <TabsList>
          {first.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
            </TabsTrigger>
          ))}
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {topology && <TabsTrigger value={topology.id}>{topology.label}</TabsTrigger>}
          <TabsTrigger value="metadata">Metadata</TabsTrigger>
          {after.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
            </TabsTrigger>
          ))}
          <TabsTrigger value="yaml">YAML</TabsTrigger>
          <TabsTrigger value="events">Events</TabsTrigger>
          {hasLogs && <TabsTrigger value="logs">Logs</TabsTrigger>}
        </TabsList>
        {extra.map((t) => (
          <TabsContent key={t.id} value={t.id}>
            {t.content}
          </TabsContent>
        ))}
        <TabsContent value="overview">
          <OverviewTab obj={obj} view={view} objRef={objRef} />
        </TabsContent>
        <TabsContent value="metadata">
          <MetadataTab obj={obj} />
        </TabsContent>
        {hasTopology && (
          <TabsContent value="topology">
            <ViewTab tab={TOPOLOGY_TAB} obj={obj} />
          </TabsContent>
        )}
        <TabsContent value="yaml">
          <YamlTab objRef={objRef} obj={obj} namespaced={type?.namespaced ?? !!objRef.namespace} />
        </TabsContent>
        <TabsContent value="events">
          <EventsPanel objRef={objRef} obj={obj} />
        </TabsContent>
        {hasLogs && (
          <TabsContent value="logs">{obj.kind === "Pod" ? <LogsPanel objRef={objRef} pod={obj} /> : <PodSetLogsPanel sets={podSets} kind={obj.kind} />}</TabsContent>
        )}
      </Tabs>
    </div>
    </DrillProvider>
  )
}
