import { arrayMove } from "@dnd-kit/sortable"
import { Code2, Eye, PencilRuler, Plus } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { Link } from "react-router"
import { parse, stringify } from "yaml"
import { useResourceList } from "@/api/hooks"
import { DraftViewContext, IDP_TYPES, useFleetDiscovery } from "@/api/idpHooks"
import { HUB_CLUSTER, IDP_GROUP, IDP_VERSION, type DetailTab, type View, type ViewSpec, type Widget } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { useScope, useScreenScope } from "@/app/scope"
import { BuiltInBadge } from "@/components/atoms/BuiltInBadge"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { SelectField } from "@/components/molecules/SelectField"
import { SortableItem, SortableList } from "@/components/molecules/SortableList"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { StudioLayout } from "@/components/templates/StudioLayout"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { typeKey } from "@/lib/k8s"
import { paths } from "@/lib/routing"
import { cn } from "@/lib/utils"
import { ResourceDetail } from "../ResourceDetail"
import { ResourceTable } from "../ResourceTable"
import { TOPOLOGY_TAB_ID } from "../widgets/OwnershipTopology"
import { PageCanvas } from "../widgets/PageCanvas"
import { nameFrom, newNameError, Section } from "./fields"
import { useStudioSave } from "./useStudioSave"
import { ActionsInspector, ListInspector, newTab, OverviewInspector, TabInspector, TopologyInspector, ViewSettings } from "./ViewInspectors"
import { WidgetInspector } from "./WidgetInspector"
import { AddWidgetGrid, widgetEdits, WidgetOutline } from "./WidgetPalette"

type Mode = "design" | "preview" | "yaml"

/** What of the view is being edited: each previews where it shows. */
type Part = { kind: "view" } | { kind: "list" } | { kind: "overview" } | { kind: "tab"; index: number } | { kind: "actions" } | { kind: "topology" }

const objectKey = (o: ClusterObject) => `${o.$cluster}/${o.metadata.namespace ?? ""}/${o.metadata.name}`

/** A View nobody has saved, of the type `target`, for `ViewBuilder` to build and create. */
export function blankView(target = { group: "", resource: "" }): ClusterObject<View> {
  return { $cluster: HUB_CLUSTER, apiVersion: `${IDP_GROUP}/${IDP_VERSION}`, kind: "View", metadata: { name: "" }, spec: { target } }
}

/** Why a new View can't be saved as `name` for `target`, if it can't: a type has one View, which every list and object of it reads. */
function useNewViewError(name: string, target: ViewSpec["target"], isNew: boolean) {
  const saved = (useResourceList(isNew ? IDP_TYPES.views : null).data?.items ?? []) as ClusterObject<View>[]
  if (!isNew) return undefined
  if (!target.resource) return "Name the resource it is the view of."
  const other = saved.find((v) => v.spec.target.group === target.group && v.spec.target.resource === target.resource)
  if (other) return `${typeKey(target)} has a view already: “${other.metadata.name}”. Edit that one instead.`
  return newNameError(name, saved.map((v) => v.metadata.name), "view")
}

/** The id an object's screen gives a view's tab. */
const detailTabId = (t: DetailTab) => (t.id === TOPOLOGY_TAB_ID ? t.id : `view:${t.id}`)

function OutlineEntry({ active, icon, label, detail, onClick }: { active: boolean; icon: string; label: string; detail?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn("flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent", active && "bg-accent font-medium")}>
      <DynamicIcon name={icon} className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
      {detail !== undefined && <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{detail}</span>}
    </button>
  )
}

/**
 * The Studio for a View: how a type is listed, what its objects'
 * pages show (the Overview's summary, its own tabs, laid out as a Page is),
 * the actions they offer and how they relate to others. It previews on the
 * real list and object screens, which read the draft in place of the saved
 * view (`DraftViewContext`), with live objects of the type in scope; saving
 * writes it back to the hub. With `onCreated`, `view` is new (`blankView`):
 * it is named here, Save creates it, and `onCreated` gets it.
 */
export function ViewBuilder({ view, onCreated }: { view: ClusterObject<View>; onCreated?: (view: ClusterObject<View>) => void }) {
  const [draft, setDraft] = useState<ViewSpec>(view.spec)
  const isNew = !!onCreated
  // A new View's name follows its resource until it is given one of its own.
  const [ownName, setOwnName] = useState<string>()
  const name = isNew ? (ownName ?? nameFrom(draft.target.resource)) : view.metadata.name
  const nameError = useNewViewError(name, draft.target, isNew)
  const [part, setPart] = useState<Part>({ kind: "view" })
  const [widget, setWidget] = useState<string>()
  const [action, setAction] = useState<number>()
  const [mode, setMode] = useState<Mode>("design")
  const [yamlText, setYamlText] = useState("")
  const [yamlError, setYamlError] = useState<string>()
  const [sampleKey, setSampleKey] = useState<string>()
  // The object's tab picked on its preview, until another part is picked.
  const [ownDetailTab, setOwnDetailTab] = useState<string>()

  const { base, dirty, manifest, actions, notice } = useStudioSave({
    type: IDP_TYPES.views,
    object: isNew ? { ...view, metadata: { ...view.metadata, name } } : view,
    draft,
    invalid: !!yamlError || !!nameError,
    noun: "view",
    plural: "Views",
    saved: `View “${name}” ${isNew ? "created" : "saved"}`,
    onCreated: onCreated as ((obj: ClusterObject<View>) => void) | undefined,
    onDiscard: (spec) => {
      setDraft(spec)
      setPart({ kind: "view" })
      setWidget(undefined)
    },
  })
  const draftView = useMemo(() => ({ ...base, spec: draft }), [base, draft])

  // Its objects, where the scope says: the portal's own are the hub's alone.
  const { group, resource } = draft.target
  const idp = group === IDP_GROUP
  const { scope } = useScope()
  const cluster = idp ? HUB_CLUSTER : scope.cluster
  const discovery = useFleetDiscovery(cluster, group)
  const type = discovery.data?.find((t) => t.group === group && t.resource === resource)
  const namespaced = type?.namespaced ?? true
  useScreenScope({ uses: { cluster: !idp, namespace: !idp && namespaced } })
  const listQuery = type ? { cluster, group, version: type.version, resource, namespace: namespaced ? scope.namespace || undefined : undefined } : null
  const list = useResourceList(listQuery)
  const objects = useMemo(() => (list.data?.items ?? []) as ClusterObject[], [list.data])
  const sample = objects.find((o) => objectKey(o) === sampleKey) ?? objects[0]
  const sampleRef = sample && type ? { cluster: sample.$cluster, group, version: type.version, resource, namespace: sample.metadata.namespace, name: sample.metadata.name } : undefined

  const tabs = draft.tabs ?? []
  const setTabs = (next: DetailTab[]) => setDraft((d) => ({ ...d, tabs: next.length ? next : undefined }))
  const tabIndex = part.kind === "tab" && part.index < tabs.length ? part.index : undefined
  const tab = tabIndex === undefined ? undefined : tabs[tabIndex]
  const setTabWidgets = (widgets: Widget[]) => tabIndex !== undefined && setTabs(tabs.map((t, i) => (i === tabIndex ? { ...t, widgets } : t)))
  const edits = widgetEdits(tab?.widgets ?? [], setTabWidgets, widget, setWidget)
  const selectedWidget = tab?.widgets.find((w) => w.id === widget)
  const pick = (p: Part) => {
    setPart(p)
    setWidget(undefined)
    setAction(undefined)
    setOwnDetailTab(undefined)
  }
  const addTab = () => {
    setTabs([...tabs, newTab(tabs)])
    pick({ kind: "tab", index: tabs.length })
  }
  const moveTab = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || to >= tabs.length) return
    setTabs(arrayMove(tabs, from, to))
    if (tabIndex === from) setPart({ kind: "tab", index: to })
  }
  const tabContext = useMemo(() => ({ object: sample }), [sample])

  const switchMode = (m: Mode) => {
    if (m === "yaml") {
      setYamlText(stringify(manifest(draft), { lineWidth: 0 }))
      setYamlError(undefined)
    }
    setMode(m)
  }
  const onYaml = (text: string) => {
    setYamlText(text)
    try {
      const obj = parse(text)
      if (obj?.kind !== "View" || typeof obj?.spec?.target?.resource !== "string") throw new Error("Expected a View with spec.target")
      setDraft(obj.spec)
      if (isNew && typeof obj.metadata?.name === "string" && obj.metadata.name !== name) setOwnName(obj.metadata.name)
      setYamlError(undefined)
    } catch (e) {
      setYamlError((e as Error).message)
    }
  }

  const toolbar = (
    <>
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <DynamicIcon name={draft.icon ?? iconForKind(type?.kind ?? "", group)} />
        <span className="truncate text-sm font-semibold">{type?.kind ?? resource}</span>
        <span className="hidden shrink-0 font-mono text-xs text-muted-foreground @6xl:inline">views/{name || "…"}</span>
        {isNew && <span className="shrink-0 rounded-full bg-muted px-2 text-[11px] font-medium">New</span>}
        {/* The notice under the toolbar says it too, where there's no room for both. */}
        <span className="hidden shrink-0 @6xl:inline-flex">
          <BuiltInBadge obj={base} />
        </span>
        {dirty && <span className="rounded-full bg-status-warning/20 px-2 text-[11px] font-medium">Unsaved</span>}
      </div>
      <ToggleGroup type="single" variant="outline" size="sm" value={mode} onValueChange={(m) => m && switchMode(m as Mode)} className="shrink-0 md:mx-auto">
        <ToggleGroupItem value="design" className="gap-1.5 px-3 text-xs"><PencilRuler className="size-3.5" /> Design</ToggleGroupItem>
        <ToggleGroupItem value="preview" className="gap-1.5 px-3 text-xs"><Eye className="size-3.5" /> Preview</ToggleGroupItem>
        <ToggleGroupItem value="yaml" className="gap-1.5 px-3 text-xs"><Code2 className="size-3.5" /> YAML</ToggleGroupItem>
      </ToggleGroup>
      {/* Where the toolbar is one row, the actions keep it: the title truncates first. */}
      <div className="flex flex-wrap items-center gap-1.5 md:shrink-0 md:flex-nowrap">
        {type && (
          <Button size="sm" variant="ghost" asChild>
            <Link to={paths.list({ cluster, group, version: type.version, resource })}>Open list</Link>
          </Button>
        )}
        {actions}
      </div>
    </>
  )

  const outline = (
    <div className="flex flex-col">
      <Section title="View">
        <div className="flex flex-col gap-0.5">
          <OutlineEntry active={part.kind === "view"} icon="settings" label="Settings" onClick={() => pick({ kind: "view" })} />
          <OutlineEntry active={part.kind === "list"} icon="clipboard-list" label="List" detail={draft.columns ? `${draft.columns.length} columns` : draft.extraColumns?.length ? `+${draft.extraColumns.length}` : undefined} onClick={() => pick({ kind: "list" })} />
          <OutlineEntry active={part.kind === "overview"} icon="scroll-text" label="Overview" detail={draft.summary?.length || undefined} onClick={() => pick({ kind: "overview" })} />
          <OutlineEntry active={part.kind === "actions"} icon="play" label="Actions" detail={draft.actions?.length || undefined} onClick={() => pick({ kind: "actions" })} />
          <OutlineEntry active={part.kind === "topology"} icon="network" label="Topology" detail={draft.topology ? "set" : undefined} onClick={() => pick({ kind: "topology" })} />
        </div>
      </Section>
      <Section
        title={`Tabs · ${tabs.length}`}
        action={
          <Button variant="ghost" size="xs" onClick={addTab}>
            <Plus /> Tab
          </Button>
        }
      >
        <SortableList ids={tabs.map((_, i) => String(i))} onMove={moveTab}>
          <div className="flex flex-col gap-0.5">
            {tabs.map((t, i) => (
              <SortableItem key={i} id={String(i)} label={`Reorder ${t.label}`}>
                {({ handle, dragging }) => (
                  <div className={cn("flex items-center rounded-md pl-0.5 hover:bg-accent", tabIndex === i && !widget && "bg-accent font-medium", dragging && "bg-card shadow-lg ring-1 ring-border dark:bg-background")}>
                    {handle}
                    <button type="button" onClick={() => pick({ kind: "tab", index: i })} className="flex min-w-0 flex-1 items-center gap-2 py-1 pr-2 pl-1 text-left text-xs">
                      <span className="truncate">{t.label}</span>
                      <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{t.placement === "afterOverview" || t.id === TOPOLOGY_TAB_ID ? "after" : "before"}</span>
                    </button>
                  </div>
                )}
              </SortableItem>
            ))}
          </div>
        </SortableList>
        {!tabs.length && <p className="text-[11px] text-muted-foreground">No tabs of its own: its objects' pages have only the ones every object has.</p>}
      </Section>
      {tab && (
        <>
          <Section title={`${tab.label} · ${tab.widgets.length}`}>
            <WidgetOutline widgets={tab.widgets} selected={widget} onSelect={setWidget} onMove={edits.move} />
            {!tab.widgets.length && <p className="text-[11px] text-muted-foreground">Empty tab. Add a widget below.</p>}
          </Section>
          <Section title="Add widget">
            <AddWidgetGrid onAdd={edits.add} />
          </Section>
        </>
      )}
      <Section title="Preview with">
        <SelectField
          value={sample ? objectKey(sample) : undefined}
          options={objects.map((o) => ({ value: objectKey(o), label: o.metadata.namespace ? `${o.metadata.namespace}/${o.metadata.name}` : o.metadata.name, keywords: [o.$cluster] }))}
          onChange={setSampleKey}
          placeholder={list.isPending && listQuery ? "Loading…" : "None in scope"}
          disabled={!objects.length}
        />
        <p className="text-[11px] text-muted-foreground">An object of the type in the top bar's scope, which tabs, the overview and actions are shown on.</p>
      </Section>
    </div>
  )

  const inspector =
    part.kind === "list" ? (
      <ListInspector spec={draft} onChange={setDraft} />
    ) : part.kind === "overview" ? (
      <OverviewInspector spec={draft} onChange={setDraft} />
    ) : part.kind === "actions" ? (
      <ActionsInspector actions={draft.actions ?? []} onChange={(a) => setDraft((d) => ({ ...d, actions: a }))} open={action} onOpen={setAction} />
    ) : part.kind === "topology" ? (
      <TopologyInspector topology={draft.topology} onChange={(topology) => setDraft((d) => ({ ...d, topology }))} />
    ) : tab && selectedWidget ? (
      // Keyed by position, not id: renaming the widget must not remount the inspector and drop focus from the ID field.
      <WidgetInspector key={`${tabIndex}/${tab.widgets.indexOf(selectedWidget)}`} widget={selectedWidget} page={{ title: tab.label, widgets: tab.widgets }} onChange={(w) => edits.replace(selectedWidget.id, w)} />
    ) : tab ? (
      <TabInspector
        tab={tab}
        tabs={tabs}
        onChange={(t) => setTabs(tabs.map((x, i) => (i === tabIndex ? t : x)))}
        onRemove={() => {
          setTabs(tabs.filter((_, i) => i !== tabIndex))
          pick({ kind: "view" })
        }}
      />
    ) : (
      <ViewSettings spec={draft} onChange={setDraft} kind={type?.kind} rename={isNew ? { name, onChange: setOwnName, error: nameError } : undefined} />
    )

  const noSample = (
    <p className="py-20 text-center text-sm text-muted-foreground">
      {!type ? `No cluster in scope serves ${typeKey({ group, resource })}.` : list.isPending ? "Loading…" : `No ${type.kind} in scope to preview on. Pick another cluster or namespace in the top bar.`}
    </p>
  )
  const listPreview = type ? <ResourceTable key={`${cluster}/${scope.namespace}`} query={listQuery!} actions="all" pageSize={10} search /> : noSample
  // The object's screen opens where the part shows: its tab, its overview (actions are in its header), its topology.
  const detailTab = tab ? detailTabId(tab) : part.kind === "topology" ? TOPOLOGY_TAB_ID : "overview"
  const objectPreview = (opened?: string) => (sampleRef ? <ResourceDetail key={objectKey(sample!)} objRef={sampleRef} tab={ownDetailTab ?? opened} onTabChange={setOwnDetailTab} onDeleted={() => setSampleKey(undefined)} /> : noSample)

  let canvas: ReactNode
  if (mode === "preview") {
    canvas = (
      <div className="flex flex-col gap-8">
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-muted-foreground">List</h2>
          {listPreview}
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-muted-foreground">Object</h2>
          {objectPreview()}
        </section>
      </div>
    )
  } else if (part.kind === "view" || part.kind === "list") {
    canvas = listPreview
  } else if (tab) {
    canvas = sample ? (
      <>
        <PageCanvas widgets={tab.widgets} context={tabContext} editing={{ selectedId: widget, onSelect: setWidget, onMove: edits.move, onRemove: edits.remove, onDuplicate: edits.duplicate }} />
        {!tab.widgets.length && <p className="py-20 text-center text-sm text-muted-foreground">Empty tab. Add a widget from the left.</p>}
      </>
    ) : (
      noSample
    )
  } else {
    canvas = objectPreview(detailTab)
  }

  return (
    <DraftViewContext.Provider value={draftView}>
      <StudioLayout toolbar={toolbar} left={mode === "design" ? outline : undefined} right={mode === "design" ? inspector : undefined} notice={notice} dirty={dirty}>
        {mode === "yaml" ? (
          <div className="flex flex-col gap-2">
            {yamlError && (
              <Alert variant="destructive" className="py-2">
                <AlertDescription className="font-mono text-xs">{yamlError}</AlertDescription>
              </Alert>
            )}
            <YamlEditor value={yamlText} onChange={onYaml} height="calc(var(--screen-vh) - 12rem)" />
          </div>
        ) : (
          <div onClick={(e) => e.target === e.currentTarget && setWidget(undefined)} className="min-h-full p-3 md:p-6">
            {discovery.data ? canvas : <Skeleton className="h-64" />}
          </div>
        )}
      </StudioLayout>
    </DraftViewContext.Provider>
  )
}
