import { arrayMove } from "@dnd-kit/sortable"
import { Code2, Eye, PencilRuler, RotateCcw, Save, Undo2 } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { toast } from "sonner"
import { parse, stringify } from "yaml"
import { useCan, useDeleteResource, useResourceList, useUpdateResource } from "@/api/hooks"
import { IDP_TYPES, useProfiles } from "@/api/idpHooks"
import { HUB_CLUSTER, onTheHub, type AccessPolicy, type Page, type PageSpec, type Widget } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { scopeUses, useScreenScope } from "@/app/scope"
import { BuiltInBadge } from "@/components/atoms/BuiltInBadge"
import { DynamicIcon, ICON_NAMES } from "@/components/atoms/DynamicIcon"
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog"
import { SelectField } from "@/components/molecules/SelectField"
import { SortableItem, SortableList } from "@/components/molecules/SortableList"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { StudioLayout } from "@/components/templates/StudioLayout"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { glob } from "@/lib/access"
import { customizedReason, isBuiltIn, isCustomized } from "@/lib/k8s"
import { paths } from "@/lib/routing"
import { cn } from "@/lib/utils"
import { PageCanvas } from "../widgets/PageCanvas"
import { AreaField, RequiresField, Section, TextField } from "./fields"
import { WidgetInspector } from "./WidgetInspector"
import { uniqueId, WIDGET_TEMPLATES } from "./widgetTemplates"

type Mode = "design" | "preview" | "yaml"

function PageSettings({ spec, onChange, name }: { spec: PageSpec; onChange: (s: PageSpec) => void; name: string }) {
  const policies = useResourceList(IDP_TYPES.accessPolicies)
  const visibleTo = (policies.data?.items as AccessPolicy[] | undefined)?.filter((p) => p.spec.ui?.pages?.some((g) => glob(g, name))) ?? []
  // Profiles lay out the sidebar: every section, in every Profile, that lists this page.
  const { profiles } = useProfiles()
  const inProfiles = profiles
    .flatMap((profile) => (profile.spec.sections ?? []).filter((sec) => sec.items?.some((it) => it.page === name)).map((sec) => ({ profile, section: sec.title })))
    .sort((a, b) => (a.profile.spec.order ?? Infinity) - (b.profile.spec.order ?? Infinity))
  return (
    <div className="flex flex-col">
      <Section title="Page">
        <TextField label="Title" value={spec.title} onChange={(title) => onChange({ ...spec, title })} />
        <AreaField label="Description" value={spec.description} onChange={(description) => onChange({ ...spec, description: description || undefined })} rows={2} />
        <SelectField label="Icon" value={spec.icon ?? ""} options={ICON_NAMES.map((n) => ({ value: n, label: <span className="flex items-center gap-2"><DynamicIcon name={n} />{n}</span> }))} onChange={(icon) => onChange({ ...spec, icon })} />
        <RequiresField
          value={spec.requires}
          onChange={(requires) => onChange({ ...spec, requires })}
          hint="Hidden from the sidebar and search until a cluster serves each of these types, e.g. applications.argoproj.io."
        />
      </Section>
      <Section title="In profiles">
        {inProfiles.length ? (
          <ul className="flex flex-col gap-1 text-xs">
            {inProfiles.map(({ profile, section }) => (
              <li key={`${profile.metadata.name}/${section}`} className="flex items-center justify-between gap-2">
                <Link className="flex min-w-0 items-center gap-1.5 text-primary hover:underline" to={paths.object({ ...IDP_TYPES.profiles, name: profile.metadata.name })}>
                  <DynamicIcon name={profile.spec.icon ?? "user"} className="size-3.5" />
                  <span className="truncate">{profile.spec.displayName}</span>
                  {profile.spec.default && <span className="text-[10px] text-muted-foreground">default</span>}
                </Link>
                <span className="truncate text-muted-foreground">{section}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No profile lists this page yet. Add it to a section from a profile's Edit form.</p>
        )}
      </Section>
      <Section title="Who sees this page">
        {visibleTo.length ? (
          <ul className="flex flex-col gap-1 text-xs">
            {visibleTo.map((p) => (
              <li key={p.metadata.name} className="flex items-center justify-between gap-2">
                <Link className="font-mono text-primary hover:underline" to={paths.object({ ...IDP_TYPES.accessPolicies, name: p.metadata.name })}>
                  {p.metadata.name}
                </Link>
                <span className="truncate text-muted-foreground">{p.spec.subjects.map((s) => s.name).join(", ")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No AccessPolicy lists this page in <code>ui.pages</code> yet — only admins with <code>*</code> will see it.</p>
        )}
      </Section>
    </div>
  )
}

/**
 * The Studio: a visual editor for a Page CR. The canvas renders live data;
 * saving writes the Page back to the hub cluster, where it is immediately
 * what everyone sees.
 */
export function PageBuilder({ page }: { page: ClusterObject<Page> }) {
  const update = useUpdateResource()
  const [base, setBase] = useState(page)
  // Saving a built-in page creates the hub's customized copy of it.
  const builtIn = isBuiltIn(base)
  const canUpdate = useCan(builtIn ? "create" : "update", { cluster: HUB_CLUSTER, group: IDP_TYPES.pages.group, resource: "pages", namespaced: false })
  // A customized built-in resets by deleting the hub's copy. The page is then
  // fetched again as the built-in, and the Studio opens on that (StudioPage
  // keys this component by uid).
  const customized = isCustomized(base)
  const canReset = useCan("delete", { cluster: HUB_CLUSTER, group: IDP_TYPES.pages.group, resource: "pages", namespaced: false })
  const reset = useDeleteResource()
  const [confirmReset, setConfirmReset] = useState(false)
  const doReset = () =>
    reset.mutate(
      { ...IDP_TYPES.pages, name: page.metadata.name, reset: true },
      {
        onSuccess: () => toast.success(`Page “${page.metadata.name}” reset to built-in`),
        onError: (err) => toast.error("Reset failed", { description: (err as Error).message }),
      },
    )
  const [draft, setDraft] = useState<PageSpec>(page.spec)
  useScreenScope({ uses: scopeUses(draft.widgets) })
  const [selected, setSelected] = useState<string>()
  const [mode, setMode] = useState<Mode>("design")
  const [yamlText, setYamlText] = useState("")
  const [yamlError, setYamlError] = useState<string>()

  const dirty = JSON.stringify(draft) !== JSON.stringify(base.spec)
  const selectedWidget = draft.widgets.find((w) => w.id === selected)
  const ids = useMemo(() => new Set(draft.widgets.map((w) => w.id)), [draft.widgets])

  const manifest = (spec: PageSpec) => {
    const { $cluster: _c, $builtIn: _b, ...rest } = base
    void _c
    void _b
    return { ...rest, spec }
  }

  const setWidgets = (widgets: Widget[]) => setDraft((d) => ({ ...d, widgets }))
  const replaceWidget = (id: string, w: Widget) => {
    setWidgets(draft.widgets.map((x) => (x.id === id ? w : x)))
    if (w.id !== id) setSelected(w.id)
  }
  const add = (type: Widget["type"]) => {
    const t = WIDGET_TEMPLATES.find((x) => x.type === type)!
    const w = t.create(uniqueId(type, ids))
    const at = selected ? draft.widgets.findIndex((x) => x.id === selected) + 1 : draft.widgets.length
    setWidgets([...draft.widgets.slice(0, at), w, ...draft.widgets.slice(at)])
    setSelected(w.id)
  }
  const move = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || to >= draft.widgets.length) return
    setWidgets(arrayMove(draft.widgets, from, to))
  }
  const duplicate = (id: string) => {
    const i = draft.widgets.findIndex((w) => w.id === id)
    const copy = { ...structuredClone(draft.widgets[i]), id: uniqueId(id, ids) }
    setWidgets([...draft.widgets.slice(0, i + 1), copy, ...draft.widgets.slice(i + 1)])
    setSelected(copy.id)
  }
  const remove = (id: string) => {
    setWidgets(draft.widgets.filter((w) => w.id !== id))
    if (selected === id) setSelected(undefined)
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
      if (obj?.kind !== "Page" || !Array.isArray(obj?.spec?.widgets)) throw new Error("Expected a Page with spec.widgets")
      setDraft(obj.spec)
      setYamlError(undefined)
    } catch (e) {
      setYamlError((e as Error).message)
    }
  }

  const save = () =>
    update.mutate(
      { cluster: HUB_CLUSTER, object: manifest(draft) },
      {
        onSuccess: (saved) => {
          setBase(saved as ClusterObject<Page>)
          toast.success(`Page “${draft.title}” saved`, { description: "Live for everyone who can see it." })
        },
        onError: (err) => toast.error("Save failed", { description: (err as Error).message }),
      },
    )

  const toolbar = (
    <>
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <DynamicIcon name={draft.icon} />
        <span className="truncate text-sm font-semibold">{draft.title}</span>
        <span className="hidden shrink-0 font-mono text-xs text-muted-foreground @6xl:inline">pages/{page.metadata.name}</span>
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
        <Button size="sm" variant="ghost" asChild>
          <Link to={paths.page(page.metadata.name)}>Open page</Link>
        </Button>
        <Button size="sm" variant="outline" disabled={!dirty} onClick={() => (setDraft(base.spec), setSelected(undefined))}>
          <Undo2 /> Discard
        </Button>
        {customized && (
          <Button size="sm" variant="outline" disabled={!canReset || reset.isPending} onClick={() => setConfirmReset(true)} title={canReset ? customizedReason() : "Your access policies don't allow deleting Pages, which resetting does."}>
            <RotateCcw /> Reset to built-in
          </Button>
        )}
        <ConfirmDialog
          open={confirmReset}
          onOpenChange={setConfirmReset}
          title={`Reset page ${page.metadata.name} to built-in?`}
          description={`${customizedReason()} ${dirty ? "Your saved changes and the unsaved ones here are lost." : "Your changes are lost."}`}
          confirmLabel="Reset"
          destructive
          onConfirm={() => {
            setConfirmReset(false)
            doReset()
          }}
        />
        <Button size="sm" disabled={!dirty || !canUpdate || update.isPending || !!yamlError} onClick={save} title={canUpdate ? (builtIn ? `Saves a customized copy of this built-in page ${onTheHub()}` : undefined) : `Your access policies don't allow ${builtIn ? "creating" : "updating"} Pages.`}>
          <Save /> {update.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </>
  )

  const palette = (
    <div className="flex flex-col">
      <Section title="Add widget">
        <div className="grid grid-cols-2 gap-1.5">
          {WIDGET_TEMPLATES.map((t) => (
            <button
              key={t.type}
              type="button"
              onClick={() => add(t.type)}
              title={t.description}
              className="flex flex-col items-start gap-1 rounded-lg border bg-card dark:bg-background p-2 text-left text-xs transition-colors hover:border-primary/50 hover:bg-accent"
            >
              <DynamicIcon name={t.icon} className="size-4 text-muted-foreground" />
              <span className="font-medium">{t.label}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title={`Outline · ${draft.widgets.length}`}>
        <SortableList ids={draft.widgets.map((w) => w.id)} onMove={move}>
          <div className="flex flex-col gap-0.5">
            {draft.widgets.map((w) => (
              <SortableItem key={w.id} id={w.id} label={`Reorder ${w.id}`}>
                {({ handle, dragging }) => (
                  <div className={cn("flex items-center rounded-md pl-0.5 hover:bg-accent", selected === w.id && "bg-accent font-medium", dragging && "bg-card dark:bg-background shadow-lg ring-1 ring-border")}>
                    {handle}
                    <button type="button" onClick={() => setSelected(w.id)} className="flex min-w-0 flex-1 items-center gap-2 py-1 pr-2 pl-1 text-left text-xs">
                      <DynamicIcon name={WIDGET_TEMPLATES.find((t) => t.type === w.type)?.icon} className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate font-mono">{w.id}</span>
                      <span className="ml-auto text-[10px] text-muted-foreground">{w.colSpan}/12</span>
                    </button>
                  </div>
                )}
              </SortableItem>
            ))}
          </div>
        </SortableList>
      </Section>
      <Section title="Bindings">
        <ul className="flex flex-col gap-1 font-mono text-[10.5px] text-muted-foreground">
          {draft.widgets.filter((w) => w.type === "filter" || ((w.type === "chart" || w.type === "stat") && w.selectable)).map((w) => <li key={w.id}>{`{{widgets.${w.id}.value}}`}</li>)}
          {draft.widgets.filter((w) => w.type === "table" && w.rowClick === "select").map((w) => <li key={w.id}>{`{{widgets.${w.id}.selectedRow}}`}</li>)}
          <li>{"{{scope.cluster}}"}</li>
          <li>{"{{scope.namespace ?? ''}}"}</li>
          <li>{"{{user.email}}"}</li>
        </ul>
      </Section>
    </div>
  )

  const inspector = selectedWidget ? (
    // Keyed by position, not id: renaming the widget must not remount the inspector and drop focus from the ID field.
    <WidgetInspector key={draft.widgets.indexOf(selectedWidget)} widget={selectedWidget} page={draft} onChange={(w) => replaceWidget(selectedWidget.id, w)} />
  ) : (
    <PageSettings spec={draft} onChange={setDraft} name={page.metadata.name} />
  )

  return (
    <StudioLayout
      toolbar={toolbar}
      left={mode === "design" ? palette : undefined}
      right={mode === "design" ? inspector : undefined}
      notice={
        !canUpdate ? (
          <Alert variant="warning" className="py-2">
            <AlertDescription className="text-xs">
              {builtIn
                ? `This page is built in, and saving it would make a customized copy ${onTheHub()}, which your access policies don't allow. You can experiment here, but not save.`
                : "You can experiment here, but your access policies don't allow saving Pages."}
            </AlertDescription>
          </Alert>
        ) : builtIn ? (
          <Alert className="py-2">
            <AlertDescription className="text-xs">This page ships with Kubernetic Portal. Saving makes a customized copy {onTheHub()}, which you can reset to the built-in from here at any time.</AlertDescription>
          </Alert>
        ) : undefined
      }
    >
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
        <div onClick={(e) => e.target === e.currentTarget && setSelected(undefined)} className="min-h-full p-3 md:p-6">
          <PageCanvas
            widgets={draft.widgets}
            editing={mode === "design" ? { selectedId: selected, onSelect: setSelected, onMove: move, onRemove: remove, onDuplicate: duplicate } : undefined}
          />
          {!draft.widgets.length && <p className="py-20 text-center text-sm text-muted-foreground">Empty page. Add a widget from the left.</p>}
        </div>
      )}
    </StudioLayout>
  )
}
