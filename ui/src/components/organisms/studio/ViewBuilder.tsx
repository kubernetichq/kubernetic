import { Code2, Eye, PencilRuler } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"
import { Link } from "react-router"
import { parse, stringify } from "yaml"
import { useResourceList } from "@/api/hooks"
import { DraftViewContext, IDP_TYPES, useAnyResourceList, useFleetDiscovery } from "@/api/idpHooks"
import { HUB_CLUSTER, IDP_GROUP, IDP_VERSION, type View, type ViewSpec, type Widget } from "@/api/idp"
import type { ClusterObject, ListResult } from "@/api/types"
import { useScope, useScreenScope } from "@/app/scope"
import { BuiltInBadge } from "@/components/atoms/BuiltInBadge"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { SelectField } from "@/components/molecules/SelectField"
import { StudioLayout, StudioYaml } from "@/components/templates/StudioLayout"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { isAnyResource, typeOfRow, typesOf } from "@/lib/anyType"
import { typeColumns } from "@/lib/columns"
import { typeKey } from "@/lib/k8s"
import { paths } from "@/lib/routing"
import { ResourceDetail } from "../ResourceDetail"
import { ResourceTable } from "../ResourceTable"
import { TOPOLOGY_TAB_ID } from "../widgets/OwnershipTopology"
import { nameFrom, newNameError, OutlineEntry, Section } from "./fields"
import { useStudioSave } from "./useStudioSave"
import { readsNewest, useNewest } from "../useNewest"
import { ListDesign, ObjectDesign, ownColumns, shownWidgets, withOwnColumns, withShownWidgets, type Selection, type ShownTab } from "./ViewCanvas"
import { ActionInspector, ColumnInspector, newTab, OverviewInspector, TabInspector, TopologyInspector, TypeColumnInspector, ViewSettings } from "./ViewInspectors"
import { WidgetInspector } from "./WidgetInspector"
import { AddWidgetGrid, widgetEdits, WidgetOutline } from "./WidgetPalette"

type Mode = "design" | "preview" | "yaml"

const objectKey = (o: ClusterObject) => `${o.$cluster}/${o.kind ?? ""}/${o.metadata.namespace ?? ""}/${o.metadata.name}`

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

/**
 * The Studio for a View: how a type is listed and what its objects' pages
 * show, edited in place, as a Page is on its canvas. The canvas draws the
 * type's list (its columns over live rows) and one of its objects (the
 * header with the view's actions, its tabs, the Overview's summary and the
 * widgets of the tab shown), and each part is picked there to edit in the
 * inspector, dragged to reorder, removed with its ×, and added with a +.
 * Preview shows the real list and object screens, which read the draft in
 * place of the saved view (`DraftViewContext`); saving writes it back to the
 * hub. With `onCreated`, `view` is new (`blankView`): it is named here, Save
 * creates it, and `onCreated` gets it.
 */
export function ViewBuilder({ view, onCreated }: { view: ClusterObject<View>; onCreated?: (view: ClusterObject<View>) => void }) {
  const [draft, setDraft] = useState<ViewSpec>(view.spec)
  const isNew = !!onCreated
  // A new View's name follows its resource until it is given one of its own.
  const [ownName, setOwnName] = useState<string>()
  const name = isNew ? (ownName ?? nameFrom(draft.target.resource)) : view.metadata.name
  const nameError = useNewViewError(name, draft.target, isNew)
  const [selection, setSelection] = useState<Selection>({ kind: "view" })
  const [shown, setShown] = useState<ShownTab>(() => (view.spec.tabs?.some((t) => t.placement !== "afterOverview" && t.id !== TOPOLOGY_TAB_ID) ? view.spec.tabs.findIndex((t) => t.placement !== "afterOverview" && t.id !== TOPOLOGY_TAB_ID) : "overview"))
  const [mode, setMode] = useState<Mode>("design")
  const [yamlText, setYamlText] = useState("")
  const [yamlError, setYamlError] = useState<string>()
  const [sampleKey, setSampleKey] = useState<string>()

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
      setSelection({ kind: "view" })
      setShown("overview")
    },
  })
  const draftView = useMemo(() => ({ ...base, spec: draft }), [base, draft])

  // Its objects, where the scope says: the portal's own are the hub's alone.
  const { group, resource } = draft.target
  const idp = group === IDP_GROUP
  const { scope } = useScope()
  const cluster = idp ? HUB_CLUSTER : scope.cluster
  const discovery = useFleetDiscovery(cluster, group)
  const type = typesOf(draft.target, discovery.data)[0]
  const namespaced = type?.namespaced ?? true
  useScreenScope({ uses: { cluster: !idp, namespace: !idp && namespaced } })
  const listQuery = type ? { cluster, group, version: type.version, resource, namespace: namespaced ? scope.namespace || undefined : undefined, ...(draft.labelSelector ? { labelSelector: draft.labelSelector } : {}) } : null
  const list = useAnyResourceList(listQuery)
  const objects = useMemo(() => (list.data?.items ?? []) as ClusterObject[], [list.data])
  const rows = useNewest(objects, listQuery ?? { cluster }, readsNewest(draft.columns, draft.extraColumns) ? draft.newest : undefined) ?? objects
  const table = (list.data as ListResult | undefined)?.columns
  const sample = objects.find((o) => objectKey(o) === sampleKey) ?? objects[0]
  const typeRef = type ? { cluster, group, version: type.version, resource } : undefined
  const sampleRef = sample && type ? { cluster: sample.$cluster, namespace: sample.metadata.namespace, name: sample.metadata.name, ...typeOfRow({ group, version: type.version, resource }, discovery.data, sample) } : undefined
  const kind = isAnyResource(draft.target) ? group : (type?.kind ?? resource)
  const icon = draft.icon ?? iconForKind(type?.kind ?? "", group)

  const tabs = draft.tabs ?? []
  // A tab shown that is gone (removed, or the YAML changed) shows the Overview.
  const shownTab: ShownTab = typeof shown === "number" && !tabs[shown] ? "overview" : shown
  const widgets = shownWidgets(draft, shownTab) ?? []
  const widgetId = selection.kind === "widget" ? selection.id : undefined
  const selectWidget = (id: string | undefined) => setSelection(id ? { kind: "widget", id } : shownTab === "overview" ? { kind: "overview" } : typeof shownTab === "number" ? { kind: "tab", index: shownTab } : { kind: "topology" })
  const edits = widgetEdits(widgets, (w: Widget[]) => setDraft((d) => withShownWidgets(d, shownTab, w)), widgetId, selectWidget)
  const editing = { selectedId: widgetId, onSelect: selectWidget, onMove: edits.move, onRemove: edits.remove, onDuplicate: edits.duplicate }
  // Widgets go on the Overview, a tab of the view's, or a Topology of the view's own: not every object's.
  const takesWidgets = shownTab !== "topology" || tabs.some((t) => t.id === TOPOLOGY_TAB_ID)
  const shownLabel = shownTab === "overview" ? "Overview" : shownTab === "topology" ? "Topology" : tabs[shownTab].label

  const show = (t: ShownTab) => setShown(t)
  const addTab = () => {
    setDraft((d) => ({ ...d, tabs: [...tabs, newTab(tabs)] }))
    setShown(tabs.length)
    setSelection({ kind: "tab", index: tabs.length })
  }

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
      setSelection({ kind: "view" })
      if (isNew && typeof obj.metadata?.name === "string" && obj.metadata.name !== name) setOwnName(obj.metadata.name)
      setYamlError(undefined)
    } catch (e) {
      setYamlError((e as Error).message)
    }
  }

  const toolbar = (
    <>
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <DynamicIcon name={icon} />
        <span className="truncate text-sm font-semibold">{kind}</span>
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
        {type && !isAnyResource(draft.target) && (
          <Button size="sm" variant="ghost" asChild>
            <Link to={paths.list({ cluster, group, version: type.version, resource })}>Open list</Link>
          </Button>
        )}
        {actions}
      </div>
    </>
  )

  const own = ownColumns(draft)
  const is = (s: Selection) => JSON.stringify(s) === JSON.stringify(selection)
  const left = (
    <div className="flex flex-col">
      <Section title="Preview with">
        <SelectField
          value={sample ? objectKey(sample) : undefined}
          options={objects.map((o) => ({ value: objectKey(o), label: o.metadata.namespace ? `${o.metadata.namespace}/${o.metadata.name}` : o.metadata.name, keywords: [o.$cluster] }))}
          onChange={setSampleKey}
          placeholder={list.isPending && listQuery ? "Loading…" : "None in scope"}
          disabled={!objects.length}
        />
        <p className="text-[11px] text-muted-foreground">Its objects in the top bar's scope: the canvas shows the list and this one's page.</p>
      </Section>
      {takesWidgets && (
        <Section title={`Add to ${shownLabel}`}>
          <AddWidgetGrid onAdd={edits.add} />
        </Section>
      )}
      <Section title="Layers">
        <div className="flex flex-col gap-0.5">
          <OutlineEntry active={is({ kind: "view" })} icon="settings" label="Settings" onClick={() => setSelection({ kind: "view" })} />
          <Layer title={draft.columns ? "Columns" : "Added columns"} empty={draft.columns ? "None" : "None: the type's own only"}>
            {own.map((c, i) => (
              <OutlineEntry key={i} active={is({ kind: "column", index: i })} icon="clipboard-list" label={c.header || "Untitled"} detail={c.priority ? "optional" : undefined} onClick={() => setSelection({ kind: "column", index: i })} />
            ))}
          </Layer>
          <Layer title="Actions" empty="None: Edit and Delete only">
            {(draft.actions ?? []).map((a, i) => (
              <OutlineEntry key={i} active={is({ kind: "action", index: i })} icon={a.icon ?? "play"} label={a.label || a.name} detail={a.key?.toUpperCase()} onClick={() => setSelection({ kind: "action", index: i })} />
            ))}
          </Layer>
          <Layer title="Tabs">
            {tabs.map((t, i) => (
              <OutlineEntry
                key={i}
                active={is({ kind: "tab", index: i })}
                icon="layout-dashboard"
                label={t.label}
                detail={t.id === TOPOLOGY_TAB_ID || t.placement === "afterOverview" ? "after" : "before"}
                onClick={() => (setShown(t.id === TOPOLOGY_TAB_ID ? "topology" : i), setSelection({ kind: "tab", index: i }))}
              />
            ))}
            <OutlineEntry active={is({ kind: "overview" })} icon="scroll-text" label="Overview" detail={draft.summary?.length ? `${draft.summary.length} fields` : undefined} onClick={() => (setShown("overview"), setSelection({ kind: "overview" }))} />
            {!tabs.some((t) => t.id === TOPOLOGY_TAB_ID) && <OutlineEntry active={is({ kind: "topology" })} icon="network" label="Topology" detail={draft.topology ? "set" : undefined} onClick={() => (setShown("topology"), setSelection({ kind: "topology" }))} />}
          </Layer>
          {takesWidgets && (
            <Layer title={`${shownLabel} widgets`} empty="None">
              {!!widgets.length && <WidgetOutline widgets={widgets} selected={widgetId} onSelect={selectWidget} onMove={edits.move} />}
            </Layer>
          )}
        </div>
      </Section>
    </div>
  )

  const column = selection.kind === "column" ? own[selection.index] : undefined
  const typeColumn = selection.kind === "typeColumn" ? typeColumns(undefined, type, { showCluster: false, table }).find((c) => c.header === selection.header) : undefined
  const field = selection.kind === "field" ? draft.summary?.[selection.index] : undefined
  const action = selection.kind === "action" ? draft.actions?.[selection.index] : undefined
  const tab = selection.kind === "tab" ? tabs[selection.index] : undefined
  const widget = widgetId ? widgets.find((w) => w.id === widgetId) : undefined
  const toView = () => setSelection({ kind: "view" })

  const inspector =
    column && selection.kind === "column" ? (
      <ColumnInspector
        key={`column-${selection.index}`}
        column={column}
        list
        first={!!draft.columns && selection.index === 0}
        onChange={(c) => setDraft((d) => withOwnColumns(d, ownColumns(d).map((x, i) => (i === selection.index ? c : x))))}
        onRemove={() => (setDraft((d) => withOwnColumns(d, ownColumns(d).filter((_, i) => i !== selection.index))), toView())}
      />
    ) : typeColumn ? (
      <TypeColumnInspector
        column={typeColumn}
        onCustomize={() => {
          setDraft((d) => withOwnColumns(d, [...ownColumns(d), { ...typeColumn }]))
          setSelection({ kind: "column", index: own.length })
        }}
      />
    ) : field && selection.kind === "field" ? (
      <ColumnInspector
        key={`field-${selection.index}`}
        column={field}
        onChange={(c) => setDraft((d) => ({ ...d, summary: (d.summary ?? []).map((x, i) => (i === selection.index ? c : x)) }))}
        onRemove={() => {
          setDraft((d) => {
            const summary = (d.summary ?? []).filter((_, i) => i !== selection.index)
            return { ...d, summary: summary.length ? summary : undefined }
          })
          setSelection({ kind: "overview" })
        }}
      />
    ) : action && selection.kind === "action" ? (
      <ActionInspector
        key={`action-${selection.index}`}
        action={action}
        onChange={(a) => setDraft((d) => ({ ...d, actions: (d.actions ?? []).map((x, i) => (i === selection.index ? a : x)) }))}
        onRemove={() => {
          setDraft((d) => {
            const actions = (d.actions ?? []).filter((_, i) => i !== selection.index)
            return { ...d, actions: actions.length ? actions : undefined }
          })
          toView()
        }}
      />
    ) : tab && selection.kind === "tab" ? (
      <TabInspector
        tab={tab}
        tabs={tabs}
        onChange={(t) => setDraft((d) => ({ ...d, tabs: (d.tabs ?? []).map((x, i) => (i === selection.index ? t : x)) }))}
        onRemove={() => {
          setDraft((d) => {
            const next = (d.tabs ?? []).filter((_, i) => i !== selection.index)
            return { ...d, tabs: next.length ? next : undefined }
          })
          setShown("overview")
          setSelection({ kind: "overview" })
        }}
      />
    ) : widget ? (
      // Keyed by position, not id: renaming the widget must not remount the inspector and drop focus from the ID field.
      <WidgetInspector key={`${shownTab}/${widgets.indexOf(widget)}`} widget={widget} page={{ title: shownLabel, widgets }} onChange={(w) => edits.replace(widget.id, w)} />
    ) : selection.kind === "overview" ? (
      <OverviewInspector />
    ) : selection.kind === "topology" ? (
      <TopologyInspector topology={draft.topology} onChange={(topology) => setDraft((d) => ({ ...d, topology }))} />
    ) : (
      <ViewSettings spec={draft} onChange={setDraft} kind={type?.kind} rename={isNew ? { name, onChange: setOwnName, error: nameError } : undefined} />
    )

  const noSample = (
    <p className="py-20 text-center text-sm text-muted-foreground">
      {!type ? `No cluster in scope serves ${typeKey({ group, resource })}.` : list.isPending ? "Loading…" : `No ${type.kind} in scope to preview on. Pick another cluster or namespace in the top bar.`}
    </p>
  )

  let canvas: ReactNode
  if (mode === "preview") {
    canvas = (
      <div className="flex flex-col gap-8">
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-muted-foreground">List</h2>
          {type ? <ResourceTable key={`${cluster}/${scope.namespace}`} query={listQuery!} actions="all" pageSize={10} search /> : noSample}
        </section>
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-muted-foreground">Object</h2>
          {sampleRef ? <ResourceDetail key={objectKey(sample!)} objRef={sampleRef} onDeleted={() => setSampleKey(undefined)} /> : noSample}
        </section>
      </div>
    )
  } else {
    canvas = (
      <div className="flex flex-col gap-8">
        {type ? (
          <ListDesign spec={draft} onChange={setDraft} type={type} table={table} objects={rows} typeRef={typeRef} loading={list.isPending} selection={selection} onSelect={setSelection} />
        ) : (
          noSample
        )}
        <ObjectDesign
          spec={draft}
          onChange={setDraft}
          sample={sample}
          typeRef={typeRef}
          kind={kind}
          icon={icon}
          shown={shownTab}
          onShow={show}
          selection={selection}
          onSelect={setSelection}
          editing={editing}
          onAddTab={addTab}
          noSample={noSample}
        />
      </div>
    )
  }

  return (
    <DraftViewContext.Provider value={draftView}>
      <StudioLayout toolbar={toolbar} left={mode === "design" ? left : undefined} right={mode === "design" ? inspector : undefined} notice={notice} dirty={dirty}>
        {mode === "yaml" ? (
          <StudioYaml value={yamlText} onChange={onYaml} error={yamlError} />
        ) : (
          <div onClick={(e) => e.target === e.currentTarget && toView()} className="min-h-full p-3 md:p-6">
            {discovery.data ? canvas : <Skeleton className="h-64" />}
          </div>
        )}
      </StudioLayout>
    </DraftViewContext.Provider>
  )
}

/** A group of the Layers outline: its entries indented under its title. */
function Layer({ title, empty, children }: { title: string; empty?: string; children: ReactNode }) {
  const items = (Array.isArray(children) ? children.flat() : [children]).filter(Boolean)
  return (
    <div className="flex flex-col gap-0.5 pt-2">
      <span className="px-2 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</span>
      <div className="flex flex-col gap-0.5 pl-2">{items.length ? children : empty && <span className="px-2 py-1 text-[11px] text-muted-foreground">{empty}</span>}</div>
    </div>
  )
}
