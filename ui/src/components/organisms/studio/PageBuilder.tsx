import { Code2, Eye, PencilRuler } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { parse, stringify } from "yaml"
import { useResourceList } from "@/api/hooks"
import { IDP_TYPES, usePages, useProfiles } from "@/api/idpHooks"
import { HUB_CLUSTER, IDP_GROUP, IDP_VERSION, type AccessPolicy, type Page, type PageSpec, type Widget } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { scopeUses, useScreenScope } from "@/app/scope"
import { BuiltInBadge } from "@/components/atoms/BuiltInBadge"
import { DynamicIcon, ICON_NAMES } from "@/components/atoms/DynamicIcon"
import { SelectField } from "@/components/molecules/SelectField"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { StudioLayout } from "@/components/templates/StudioLayout"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { glob } from "@/lib/access"
import { paths } from "@/lib/routing"
import { PageCanvas } from "../widgets/PageCanvas"
import { AreaField, RequiresField, Section, TextField } from "./fields"
import { useStudioSave } from "./useStudioSave"
import { AddWidgetGrid, widgetEdits, WidgetOutline } from "./WidgetPalette"
import { WidgetInspector } from "./WidgetInspector"

type Mode = "design" | "preview" | "yaml"

/** A Page's name, as in its URL (`/p/<name>`): an RFC 1123 label. */
const PAGE_NAME = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/

/** A name from a title: `Payments team` → `payments-team`. */
const nameOf = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 63)
    .replace(/^-+|-+$/g, "")

/** A Page nobody has saved, for `PageBuilder` to build and create. */
export function blankPage(title = "New page"): ClusterObject<Page> {
  return { $cluster: HUB_CLUSTER, apiVersion: `${IDP_GROUP}/${IDP_VERSION}`, kind: "Page", metadata: { name: "" }, spec: { title, icon: "layout-dashboard", widgets: [] } }
}

/** Why `name` can't name a new Page, if it can't. */
function useNameError(name: string, isNew: boolean) {
  const { pages } = usePages()
  if (!isNew) return undefined
  if (!name) return "A page needs a name."
  if (!PAGE_NAME.test(name)) return "Lowercase letters, digits and dashes, starting and ending with a letter or digit."
  if (pages.some((p) => p.metadata.name === name)) return `A page named “${name}” already exists.`
  return undefined
}

function PageSettings({
  spec,
  onChange,
  name,
  rename,
}: {
  spec: PageSpec
  onChange: (s: PageSpec) => void
  name: string
  /** A new Page's name, while it can still be given one. */
  rename?: { onChange: (name: string) => void; error?: string }
}) {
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
        {rename && (
          <TextField
            label="Name"
            mono
            value={name}
            onChange={rename.onChange}
            hint={rename.error ? <span className="text-destructive">{rename.error}</span> : <>Its URL: <code>/p/{name}</code>. It can't be changed once saved.</>}
          />
        )}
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
 * what everyone sees. With `onCreated`, `page` is new (`blankPage`): it is
 * named here, Save creates it, and `onCreated` gets it.
 */
export function PageBuilder({ page, onCreated }: { page: ClusterObject<Page>; onCreated?: (page: ClusterObject<Page>) => void }) {
  const [draft, setDraft] = useState<PageSpec>(page.spec)
  const isNew = !!onCreated
  // A new Page's name follows its title until it is given one of its own.
  const [ownName, setOwnName] = useState<string>()
  const name = isNew ? (ownName ?? nameOf(draft.title)) : page.metadata.name
  const nameError = useNameError(name, isNew)
  useScreenScope({ uses: scopeUses(draft.widgets) })
  const [selected, setSelected] = useState<string>()
  const [mode, setMode] = useState<Mode>("design")
  const [yamlText, setYamlText] = useState("")
  const [yamlError, setYamlError] = useState<string>()

  const { base, dirty, manifest, actions, notice } = useStudioSave({
    type: IDP_TYPES.pages,
    object: isNew ? { ...page, metadata: { ...page.metadata, name } } : page,
    draft,
    invalid: !!yamlError || !!nameError,
    noun: "page",
    plural: "Pages",
    saved: `Page “${draft.title}” ${isNew ? "created" : "saved"}`,
    onDiscard: (spec) => (setDraft(spec), setSelected(undefined)),
    onCreated: onCreated as ((obj: ClusterObject<Page>) => void) | undefined,
  })
  const selectedWidget = draft.widgets.find((w) => w.id === selected)
  const setWidgets = (widgets: Widget[]) => setDraft((d) => ({ ...d, widgets }))
  const { replace: replaceWidget, add, move, duplicate, remove } = widgetEdits(draft.widgets, setWidgets, selected, setSelected)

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
      if (isNew && typeof obj.metadata?.name === "string" && obj.metadata.name !== name) setOwnName(obj.metadata.name)
      setYamlError(undefined)
    } catch (e) {
      setYamlError((e as Error).message)
    }
  }

  const toolbar = (
    <>
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <DynamicIcon name={draft.icon} />
        <span className="truncate text-sm font-semibold">{draft.title}</span>
        <span className="hidden shrink-0 font-mono text-xs text-muted-foreground @6xl:inline">pages/{name || "…"}</span>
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
        {!isNew && (
          <Button size="sm" variant="ghost" asChild>
            <Link to={paths.page(page.metadata.name)}>Open page</Link>
          </Button>
        )}
        {actions}
      </div>
    </>
  )

  const palette = (
    <div className="flex flex-col">
      <Section title="Add widget">
        <AddWidgetGrid onAdd={add} />
      </Section>
      <Section title={`Outline · ${draft.widgets.length}`}>
        <WidgetOutline widgets={draft.widgets} selected={selected} onSelect={setSelected} onMove={move} />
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
    <PageSettings spec={draft} onChange={setDraft} name={name} rename={isNew ? { onChange: setOwnName, error: nameError } : undefined} />
  )

  return (
    <StudioLayout
      toolbar={toolbar}
      left={mode === "design" ? palette : undefined}
      right={mode === "design" ? inspector : undefined}
      notice={notice}
      dirty={dirty}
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
