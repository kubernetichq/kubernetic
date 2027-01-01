import { arrayMove } from "@dnd-kit/sortable"
import {
  AlignLeft, Code2, Eye, Folder, Hash, Image, Layers, List, Lock, PencilRuler, Plus, Server, Tags, TextCursorInput, ToggleLeft, Trash2, type LucideIcon,
} from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { parse, stringify } from "yaml"
import { useResourceList } from "@/api/hooks"
import { IDP_TYPES } from "@/api/idpHooks"
import { HUB_CLUSTER, IDP_GROUP, IDP_VERSION, type FieldSpec, type Form, type FormSpec, type FormStep } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { BuiltInBadge } from "@/components/atoms/BuiltInBadge"
import { DynamicIcon, ICON_NAMES } from "@/components/atoms/DynamicIcon"
import { SelectField } from "@/components/molecules/SelectField"
import { SortableItem, SortableList } from "@/components/molecules/SortableList"
import { StudioLayout, StudioYaml } from "@/components/templates/StudioLayout"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { paths } from "@/lib/routing"
import { cn } from "@/lib/utils"
import { FormRunner } from "../FormRunner"
import { AreaField, ListField, NameField, nameFrom, newNameError, OutlineEntry, RequiresField, Section, SwitchField, TextField, YamlField } from "./fields"
import { WhereEditor } from "./QueryEditor"
import { useStudioSave } from "./useStudioSave"
import { uniqueId } from "./widgetTemplates"

type Mode = "design" | "preview" | "yaml"

/** What of the form is being edited. */
type Part = { kind: "form" } | { kind: "resources" } | { kind: "field"; index: number }

const ICONS = ICON_NAMES.map((n) => ({ value: n, label: <span className="flex items-center gap-2"><DynamicIcon name={n} />{n}</span> }))

const FIELD_TYPES: { value: FieldSpec["type"]; label: string; icon: LucideIcon }[] = [
  { value: "text", label: "Text", icon: TextCursorInput },
  { value: "textarea", label: "Text, several lines", icon: AlignLeft },
  { value: "number", label: "Number", icon: Hash },
  { value: "boolean", label: "Switch", icon: ToggleLeft },
  { value: "select", label: "Select", icon: List },
  { value: "keyvalue", label: "Key/value pairs", icon: Tags },
  { value: "cluster", label: "Cluster", icon: Server },
  { value: "namespace", label: "Namespace", icon: Folder },
  { value: "icon", label: "Icon", icon: Image },
  { value: "list", label: "List of items", icon: Layers },
  { value: "sealed", label: "Sealed Secrets values", icon: Lock },
]
const TypeIcon = ({ type }: { type: FieldSpec["type"] }) => {
  const Icon = FIELD_TYPES.find((x) => x.value === type)?.icon ?? TextCursorInput
  return <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
}

/** A Form nobody has saved: where to make a ConfigMap, to start from. */
export function blankForm(title = "New form"): ClusterObject<Form> {
  return {
    $cluster: HUB_CLUSTER,
    apiVersion: `${IDP_GROUP}/${IDP_VERSION}`,
    kind: "Form",
    metadata: { name: "" },
    spec: {
      title,
      icon: "clipboard-list",
      cluster: "{{values.cluster}}",
      fields: [
        { name: "cluster", label: "Cluster", type: "cluster", required: true },
        { name: "namespace", label: "Namespace", type: "namespace", required: true, clusterField: "cluster" },
        { name: "name", label: "Name", type: "text", required: true, autofocus: true },
      ],
      resources: [{ apiVersion: "v1", kind: "ConfigMap", metadata: { name: "{{values.name}}", namespace: "{{values.namespace}}" }, data: {} } as never],
    },
  }
}

/** Leaves out what is unset, so a field carries only what it says; its name, label and type always. */
function compactField(f: FieldSpec): FieldSpec {
  const kept = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== "" && v !== false && !(Array.isArray(v) && !v.length)))
  return { ...kept, name: f.name, label: f.label, type: f.type } as FieldSpec
}

/** One field's settings, those of its type alone. */
function FieldInspector({ field, fields, steps, onChange, onRemove }: { field: FieldSpec; fields: FieldSpec[]; steps: FormStep[]; onChange: (f: FieldSpec) => void; onRemove: () => void }) {
  const set = (patch: Partial<FieldSpec>) => onChange(compactField({ ...field, ...patch }))
  const t = field.type
  const typed = t === "text" || t === "number" || t === "textarea"
  const clusterFields = fields.filter((f) => f.type === "cluster")
  return (
    <div className="flex flex-col">
      <Section
        title="Field"
        action={
          <Button variant="ghost" size="xs" onClick={onRemove}>
            <Trash2 /> Remove
          </Button>
        }
      >
        <TextField label="Name" value={field.name} onChange={(name) => set({ name })} mono hint={<>Read in the manifests as <code>{`{{values.${field.name || "…"}}}`}</code>.</>} />
        <TextField label="Label" value={field.label} onChange={(label) => set({ label })} />
        <SelectField label="Type" value={t} options={FIELD_TYPES.map((x) => ({ value: x.value, label: <span className="flex items-center gap-2"><TypeIcon type={x.value} />{x.label}</span> }))} onChange={(type) => set({ type: type as FieldSpec["type"] })} />
        <SwitchField label="Required" checked={field.required} onChange={(required) => set({ required })} />
        <AreaField label="Help" value={field.help} onChange={(help) => set({ help })} rows={2} />
        <TextField label="Section" value={field.section} onChange={(section) => set({ section })} hint="Fields of one section are grouped under its title." />
        {steps.length > 0 && (
          <SelectField
            label="Step"
            value={steps.some((x) => x.name === field.step) ? field.step! : steps[0].name}
            options={steps.map((x) => ({ value: x.name, label: x.title }))}
            onChange={(step) => set({ step })}
          />
        )}
      </Section>
      <Section title={FIELD_TYPES.find((x) => x.value === t)?.label ?? t}>
        {(typed || t === "select") && <TextField label="Placeholder" value={field.placeholder} onChange={(placeholder) => set({ placeholder })} />}
        {t === "sealed" && <p className="text-[11px] text-muted-foreground">Encrypted in the browser. The manifests read <code>{`{{values.${field.name || "…"}.encryptedData}}`}</code> and <code>{`{{values.${field.name || "…"}.annotations}}`}</code>.</p>}
        {t !== "cluster" && t !== "namespace" && t !== "sealed" && (
          <YamlField label="Default" value={field.default} onChange={(d) => set({ default: d })} rows={2} hint="Templated with {{user…}}." />
        )}
        {(t === "cluster" || t === "namespace") && <p className="text-[11px] text-muted-foreground">Starts at the top bar's scope.</p>}
        {typed && <SwitchField label="Focused when it opens" checked={field.autofocus} onChange={(autofocus) => set({ autofocus })} />}
        {t === "text" && (
          <>
            <SwitchField label="Generate a UUID" checked={field.generate === "uuid"} onChange={(on) => set({ generate: on ? "uuid" : undefined })} />
            <SwitchField label="A cron expression" checked={field.format === "cron"} onChange={(on) => set({ format: on ? "cron" : undefined })} />
            <TextField label="Pattern" value={field.pattern} onChange={(pattern) => set({ pattern })} mono placeholder="^[a-z0-9-]+$" />
            {field.pattern && <TextField label="Pattern message" value={field.patternMessage} onChange={(patternMessage) => set({ patternMessage })} />}
          </>
        )}
        {t === "textarea" && <SwitchField label="YAML, for the manifests to read as fields" checked={field.format === "yaml"} onChange={(on) => set({ format: on ? "yaml" : undefined })} />}
        {t === "number" && (
          <div className="grid grid-cols-2 gap-2">
            <TextField label="Min" value={field.min?.toString()} onChange={(v) => set({ min: v === "" || isNaN(Number(v)) ? undefined : Number(v) })} mono />
            <TextField label="Max" value={field.max?.toString()} onChange={(v) => set({ max: v === "" || isNaN(Number(v)) ? undefined : Number(v) })} mono />
          </div>
        )}
        {t === "select" && (
          <>
            {field.options?.some((o) => typeof o !== "string") ? (
              <YamlField label="Options" value={field.options} onChange={(options) => set({ options: options as FieldSpec["options"] })} hint="A list, each a value or { value, label }." />
            ) : (
              <ListField label="Options" value={field.options as string[] | undefined} onChange={(options) => set({ options })} mono hint="Comma-separated." />
            )}
            <YamlField label="Options from the cluster" value={field.optionsFrom} onChange={(optionsFrom) => set({ optionsFrom: optionsFrom as FieldSpec["optionsFrom"] })} hint={"Listed instead of Options: an option per object a query lists, { query, value, label }; or per entry of a list in one, at path."} />
          </>
        )}
        {t === "namespace" && (
          <SelectField
            label="Of the cluster in"
            value={field.clusterField ?? ""}
            options={[{ value: "", label: "The top bar's" }, ...clusterFields.map((f) => ({ value: f.name, label: f.label }))]}
            onChange={(clusterField) => set({ clusterField: clusterField || undefined })}
          />
        )}
        {t === "namespace" && (
          <YamlField label="Only those with" value={field.optionsFrom} onChange={(optionsFrom) => set({ optionsFrom: optionsFrom as FieldSpec["optionsFrom"] })} hint="The objects whose namespaces are offered, { query, value: metadata.namespace, order }. Unset: every namespace." />
        )}
        {t === "list" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <TextField label="Item called" value={field.itemLabel} onChange={(itemLabel) => set({ itemLabel })} placeholder="item" />
              <TextField label="Titled by" value={field.itemTitle} onChange={(itemTitle) => set({ itemTitle })} mono placeholder="field" />
            </div>
            <TextField label="Explained by" value={field.itemHelp} onChange={(itemHelp) => set({ itemHelp })} mono placeholder="field" />
            <YamlField label="Items from an object" value={field.itemsFrom} onChange={(itemsFrom) => set({ itemsFrom: itemsFrom as FieldSpec["itemsFrom"] })} rows={6} hint="An item for each entry of another object's list, {object, path, where, item, optional}, in place of adding them." />
            <YamlField label="Item fields" value={field.fields} onChange={(f) => set({ fields: f as FieldSpec[] | undefined })} rows={8} hint="Each item's fields, as this form's are." />
          </>
        )}
        <WhereEditor label="Asked only when" where={field.when} onChange={(when) => set({ when })} />
        <TextField label="Path" value={field.path} onChange={(path) => set({ path })} mono placeholder="inferred" hint="Where an edit reads it back in the object: inferred from the manifests when unset." />
      </Section>
    </div>
  )
}

function FormSettings({ spec, onChange, rename }: { spec: FormSpec; onChange: (s: FormSpec) => void; rename?: { name: string; onChange: (n: string) => void; error?: string } }) {
  const target = spec.target ?? { group: "", resource: "" }
  const setTarget = (t: { group: string; resource: string }) => onChange({ ...spec, target: t.resource ? t : undefined })
  return (
    <div className="flex flex-col">
      <Section title="Form">
        <TextField label="Title" value={spec.title} onChange={(title) => onChange({ ...spec, title })} />
        {rename && <NameField value={rename.name} onChange={rename.onChange} error={rename.error} />}
        <AreaField label="Description" value={spec.description} onChange={(description) => onChange({ ...spec, description: description || undefined })} rows={2} />
        <SelectField label="Icon" value={spec.icon ?? ""} options={ICONS} onChange={(icon) => onChange({ ...spec, icon: icon || undefined })} />
        <TextField label="Category" value={spec.category} onChange={(category) => onChange({ ...spec, category: category || undefined })} />
      </Section>
      <Section title="Steps">
        <YamlField
          label="Steps"
          value={spec.steps}
          onChange={(steps) => onChange({ ...spec, steps: Array.isArray(steps) && steps.length ? (steps as FormStep[]) : undefined })}
          rows={6}
          hint={<>Asks the fields a step at a time, each <code>{"{name, title, description}"}</code>: a field's Step says which. Next checks a step's fields before the next opens; the last creates. Unset, one page asks them all.</>}
        />
      </Section>
      <Section title="Creates">
        <TextField label="Cluster" value={spec.cluster} onChange={(cluster) => onChange({ ...spec, cluster })} mono hint="Where it creates, templated: usually {{values.cluster}}." />
        <TextField label="API group" value={target.group} onChange={(group) => setTarget({ ...target, group })} mono hint="Of the type it is the “New” of, on its lists. Empty for core types." />
        <TextField label="Resource" value={target.resource} onChange={(resource) => setTarget({ ...target, resource })} mono placeholder="none" />
        <WhereEditor label="Edits only those where" where={spec.edits} onChange={(edits) => onChange({ ...spec, edits: edits.length ? edits : undefined })} />
        <RequiresField value={spec.requires} onChange={(requires) => onChange({ ...spec, requires })} hint="Hidden from search and Self-service until a cluster serves the type above and each of these, e.g. applications.argoproj.io." />
      </Section>
    </div>
  )
}

/** Why a new Form can't be saved as `name`, if it can't. */
function useNameError(name: string, isNew: boolean) {
  const saved = (useResourceList(isNew ? IDP_TYPES.forms : null).data?.items ?? []) as ClusterObject<Form>[]
  return isNew ? newNameError(name, saved.map((f) => f.metadata.name), "form") : undefined
}

/**
 * The Studio for a Form: its fields, in order, each with its settings, what
 * it creates (manifest templates reading `{{values.<field>}}`), and the form
 * itself, live beside them as it opens to whoever uses it. With `onCreated`,
 * `form` is new (`blankForm`): it is named here, Save creates it, and
 * `onCreated` gets it.
 */
export function FormBuilder({ form, onCreated }: { form: ClusterObject<Form>; onCreated?: (form: ClusterObject<Form>) => void }) {
  const [draft, setDraft] = useState<FormSpec>(form.spec)
  const [part, setPart] = useState<Part>({ kind: "form" })
  const [mode, setMode] = useState<Mode>("design")
  const [yamlText, setYamlText] = useState("")
  const [yamlError, setYamlError] = useState<string>()
  const isNew = !!onCreated
  // A new Form's name follows its title until it is given one of its own.
  const [ownName, setOwnName] = useState<string>()
  const name = isNew ? (ownName ?? nameFrom(draft.title)) : form.metadata.name
  const nameError = useNameError(name, isNew)

  const { base, dirty, manifest, actions, notice } = useStudioSave({
    type: IDP_TYPES.forms,
    object: isNew ? { ...form, metadata: { ...form.metadata, name } } : form,
    draft,
    invalid: !!yamlError || !!nameError,
    noun: "form",
    plural: "Forms",
    saved: `Form “${draft.title}” ${isNew ? "created" : "saved"}`,
    onDiscard: (spec) => (setDraft(spec), setPart({ kind: "form" })),
    onCreated: onCreated as ((obj: ClusterObject<Form>) => void) | undefined,
  })

  const fields = draft.fields
  const setFields = (next: FieldSpec[]) => setDraft((d) => ({ ...d, fields: next }))
  const index = part.kind === "field" && part.index < fields.length ? part.index : undefined
  const addField = () => {
    const fieldName = uniqueId("field", new Set(fields.map((f) => f.name)))
    setFields([...fields, { name: fieldName, label: "New field", type: "text" }])
    setPart({ kind: "field", index: fields.length })
  }
  const moveField = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || to >= fields.length) return
    setFields(arrayMove(fields, from, to))
    if (index === from) setPart({ kind: "field", index: to })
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
      if (obj?.kind !== "Form" || !Array.isArray(obj?.spec?.fields) || !Array.isArray(obj?.spec?.resources)) throw new Error("Expected a Form with spec.fields and spec.resources")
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
        <span className="hidden shrink-0 font-mono text-xs text-muted-foreground @6xl:inline">forms/{name || "…"}</span>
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
            <Link to={paths.create(form.metadata.name)}>Open form</Link>
          </Button>
        )}
        {actions}
      </div>
    </>
  )

  const outline = (
    <div className="flex flex-col">
      <Section title="Form">
        <div className="flex flex-col gap-0.5">
          <OutlineEntry active={part.kind === "form"} icon="settings" label="Settings" onClick={() => setPart({ kind: "form" })} />
          <OutlineEntry active={part.kind === "resources"} icon="file-code" label="Creates" detail={draft.resources.length} onClick={() => setPart({ kind: "resources" })} />
        </div>
      </Section>
      <Section
        title={`Fields · ${fields.length}`}
        action={
          <Button variant="ghost" size="xs" onClick={addField}>
            <Plus /> Field
          </Button>
        }
      >
        <SortableList ids={fields.map((_, i) => String(i))} onMove={moveField}>
          <div className="flex flex-col gap-0.5">
            {fields.map((f, i) => (
              <SortableItem key={i} id={String(i)} label={`Reorder ${f.label}`}>
                {({ handle, dragging }) => (
                  <div className={cn("flex items-center rounded-md pl-0.5 hover:bg-accent", index === i && "bg-accent font-medium", dragging && "bg-card shadow-lg ring-1 ring-border dark:bg-background")}>
                    {handle}
                    <button type="button" onClick={() => setPart({ kind: "field", index: i })} className="flex min-w-0 flex-1 items-center gap-2 py-1 pr-2 pl-1 text-left text-xs">
                      <TypeIcon type={f.type} />
                      <span className="truncate">{f.label}</span>
                      <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">{f.name}</span>
                    </button>
                  </div>
                )}
              </SortableItem>
            ))}
          </div>
        </SortableList>
        {!fields.length && <p className="text-[11px] text-muted-foreground">No fields: it asks nothing.</p>}
      </Section>
      <Section title="Bindings">
        <ul className="flex flex-col gap-1 font-mono text-[10.5px] text-muted-foreground">
          {fields.map((f) => <li key={f.name}>{`{{values.${f.name}}}`}</li>)}
          <li>{"{{user.email}}"}</li>
        </ul>
      </Section>
    </div>
  )

  const inspector =
    index !== undefined ? (
      <FieldInspector
        // Keyed by position, not name: renaming the field must not remount the inspector and drop focus.
        key={index}
        field={fields[index]}
        fields={fields}
        steps={draft.steps ?? []}
        onChange={(f) => setFields(fields.map((x, i) => (i === index ? f : x)))}
        onRemove={() => {
          setFields(fields.filter((_, i) => i !== index))
          setPart({ kind: "form" })
        }}
      />
    ) : part.kind === "resources" ? (
      <Section title="Creates">
        <p className="text-[11px] text-muted-foreground">
          What it creates, templated with <code>{"{{values.<field>}}"}</code> and <code>{"{{user…}}"}</code>; the first is the object it is the form of, which it edits. <code>$when</code> on one creates it only when that is true.
        </p>
        <YamlField label="Manifests" value={draft.resources} onChange={(r) => setDraft((d) => ({ ...d, resources: (r as FormSpec["resources"] | undefined) ?? [] }))} rows={24} />
      </Section>
    ) : (
      <FormSettings spec={draft} onChange={setDraft} rename={isNew ? { name, onChange: setOwnName, error: nameError } : undefined} />
    )

  // The form as it opens, what it renders beside it: it starts from its fields, so it starts again when they change.
  const previewStep = index !== undefined ? fields[index].step : undefined
  const runner = (
    <div className="mx-auto max-w-5xl rounded-xl border bg-card p-4 shadow-sm md:p-6">
      <div className="mb-4 flex items-center gap-2">
        <DynamicIcon name={draft.icon} />
        <h2 className="font-semibold">{draft.title}</h2>
      </div>
      {draft.description && <p className="mb-4 text-sm text-muted-foreground">{draft.description}</p>}
      {/* At the step of the field being edited, so what changes is in view. */}
      <FormRunner key={JSON.stringify([fields, draft.steps, previewStep])} form={{ ...base, metadata: { ...base.metadata, name }, spec: draft }} step={previewStep} preview />
    </div>
  )

  return (
    <StudioLayout toolbar={toolbar} left={mode === "design" ? outline : undefined} right={mode === "design" ? inspector : undefined} notice={notice} dirty={dirty}>
      {mode === "yaml" ? (
        <StudioYaml value={yamlText} onChange={onYaml} error={yamlError} />
      ) : (
        <div className="min-h-full p-3 md:p-6">{runner}</div>
      )}
    </StudioLayout>
  )
}
