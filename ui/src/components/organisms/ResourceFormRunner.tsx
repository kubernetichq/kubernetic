import { ChevronDown, CircleCheck, FilePen, Lock, RotateCcw, TriangleAlert } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { toast } from "sonner"
import { parseAllDocuments, stringify } from "yaml"
import { useAccess, useCreateResources, useDiscovery, useEditResources, useResourceList, useWhoami } from "@/api/hooks"
import { useClusters } from "@/api/idpHooks"
import { useScopeControls } from "@/app/scope"
import type { ResourceForm } from "@/api/idp"
import type { ClusterObject, K8sObject, ObjectRef } from "@/api/types"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { FieldControl, validateField, WIDE } from "@/components/molecules/FieldControl"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { can } from "@/lib/access"
import { planEdit, planYamlEdit } from "@/lib/formEdit"
import { FORM_ANNOTATION, isEnabled, placementFields, prunable } from "@/lib/formValues"
import { parseApiVersion, typeOfObject } from "@/lib/k8s"
import { singleNamespace } from "@/lib/names"
import { paths } from "@/lib/routing"
import { renderDeep, renderString } from "@/lib/template"
import { cn } from "@/lib/utils"
import { randomUUID } from "@/lib/uuid"

type Values = Record<string, unknown>

/** Renders each of a form's manifest templates, `$when` included. */
function renderTemplates(form: ResourceForm, ctx: Record<string, unknown>): K8sObject[] {
  return form.spec.resources.map((tpl) => renderDeep(tpl, ctx))
}

/** A manifest edited by hand: its documents, or why it doesn't parse. */
function parseManifests(text: string): { objects: K8sObject[]; error?: string } {
  const docs = parseAllDocuments(text)
  const error = docs.flatMap((d) => d.errors)[0]?.message
  if (error) return { objects: [], error }
  return { objects: docs.map((d) => d.toJS() as unknown).filter((o): o is K8sObject => !!o && typeof o === "object") }
}

/** A rendered template as it is applied: stamped with the form's name, so the object can be edited with it later. */
function stamp(form: ResourceForm, { $when: _w, ...rest }: K8sObject): K8sObject {
  return { ...rest, metadata: { ...rest.metadata, annotations: { ...rest.metadata?.annotations, [FORM_ANNOTATION]: form.metadata.name } } } as K8sObject
}

/** The manifests a form applies: templates whose `$when` is falsy dropped, each stamped. */
export function renderManifests(form: ResourceForm, ctx: Record<string, unknown>): K8sObject[] {
  return renderTemplates(form, ctx)
    .filter(isEnabled)
    .map((m) => stamp(form, m))
}

/**
 * Runs a ResourceForm: fields → validated values → rendered manifests →
 * created in the target cluster. The YAML preview is exactly what is applied.
 *
 * With `edit` (an object this form created), submitting patches the objects
 * with only what the user changed (`planEdit`), so fields the form doesn't
 * manage, and changes made by hand since, survive; the preview shows the
 * objects as saving leaves them, and can be edited itself (`planYamlEdit`). It creates what the edit switches on and
 * deletes the objects it created that are now switched off. `initialValues`
 * and `live` come from `useFormEditValues`.
 */
export function ResourceFormRunner({
  form,
  layout = "full",
  fill = false,
  preview = false,
  initialValues,
  edit,
  live,
  onCreated,
}: {
  form: ResourceForm
  layout?: "full" | "compact"
  /**
   * Fills a parent of fixed height (a dialog's body, which then mustn't scroll):
   * side by side, the fields and the YAML each scroll on their own.
   */
  fill?: boolean
  /** Renders the form without allowing submission (Studio previews). */
  preview?: boolean
  /** Prefills fields, e.g. from a deep link's query string. */
  initialValues?: Values
  /** An existing object of the form's target type to edit. Its placement fields are locked. */
  edit?: ClusterObject
  /** With `edit`: the objects each manifest created, where they still exist. */
  live?: (K8sObject | undefined)[]
  onCreated?: (objects: K8sObject[], cluster: string) => void
}) {
  const user = useWhoami().data?.user
  const access = useAccess()
  const { clusters, isPending: clustersLoading } = useClusters()
  const { shown } = useScopeControls()
  // What the form opened with: in an edit, the values read back from the live objects.
  const [initial] = useState<Values>(() => {
    // Where things are created starts at what the top bar looks at, as the screen
    // shows it ("all" leaves it to pick), never at a default the form names.
    const placement = { cluster: shown.cluster === "*" ? undefined : shown.cluster, namespace: singleNamespace(shown.namespace) }
    return Object.fromEntries(
      form.spec.fields.map((f) => {
        const given = initialValues?.[f.name]
        // Editing, a field read back from the objects starts as they have it, empty when they
        // don't set it: a default there would be what the edit compares against, so picking
        // the default would change nothing. Defaults fill only what the objects don't place.
        if (edit && initialValues && f.name in initialValues && given === undefined) return [f.name, undefined]
        // A generated field is made up here, once: only a new object gets one (an edit keeps its own).
        if (given === undefined && f.generate === "uuid") return [f.name, edit ? undefined : randomUUID()]
        if (given === undefined) return [f.name, f.type === "cluster" || f.type === "namespace" ? placement[f.type] : renderDeep(f.default, { user })]
        return [f.name, f.type === "number" ? Number(given) : f.type === "boolean" ? given === true || given === "true" : given]
      }),
    )
  })
  const [values, setValues] = useState<Values>(initial)
  const locked = useMemo(() => (edit ? placementFields(form) : new Set<string>()), [form, edit])
  // The first field marked autofocus that can take typing; a locked one (editing) can't.
  const focused = form.spec.fields.find((f) => f.autofocus && !locked.has(f.name))?.name
  const [submitted, setSubmitted] = useState(false)
  const [created, setCreated] = useState<{ cluster: string; objects: K8sObject[] }>()
  const createMutation = useCreateResources()
  const editMutation = useEditResources()
  const create = edit ? editMutation : createMutation
  // Applying an existing object is a patch; RBAC checks it as one.
  const verb = edit ? "patch" : "create"

  const nsField = form.spec.fields.find((f) => f.type === "namespace")
  const nsCluster = nsField?.clusterField ? (values[nsField.clusterField] as string | undefined) : undefined
  const namespaces = useResourceList(nsCluster ? { cluster: nsCluster, group: "", version: "v1", resource: "namespaces" } : null)
  const namespacesForbidden = !!nsCluster && (namespaces.error as { status?: number } | null)?.status === 403

  const ctx = { values, user }
  const targetCluster = String(renderString(form.spec.cluster, ctx) ?? "")
  const discovery = useDiscovery(targetCluster || undefined)
  // Editing: each template rendered now and as the form opened, against the objects it created.
  const formSteps = useMemo(() => {
    if (!edit) return undefined
    const now = renderTemplates(form, { values, user })
    const base = renderTemplates(form, { values: initial, user })
    const on = now.flatMap((m, i) => (isEnabled(m) ? [i] : []))
    return planEdit(
      on.map((i) => stamp(form, now[i])),
      on.map((i) => (isEnabled(base[i]) ? stamp(form, base[i]) : undefined)),
      on.map((i) => live?.[i]),
    )
  }, [edit, form, values, initial, user, live])
  // Editing: the manifest edited by hand, which is then what's saved (still as patches of the
  // live objects). The fields lock, as changing them would render over it; Reset drops it.
  const [customYaml, setCustomYaml] = useState<string>()
  const custom = useMemo(() => (customYaml === undefined ? undefined : parseManifests(customYaml)), [customYaml])
  const steps = useMemo(() => (formSteps && custom ? planYamlEdit(custom.objects, formSteps) : formSteps), [formSteps, custom])
  // What the preview shows and access is checked on: in an edit, the objects as saving leaves them.
  const manifests = useMemo(() => steps?.map((s) => s.result) ?? renderManifests(form, { values, user }), [steps, form, values, user])
  // Editing: what the form created that the new values switch off, e.g. the Service once "expose" is off.
  const toDelete = useMemo(() => (edit && live ? prunable(form, renderTemplates(form, { values, user }), live) : []), [form, values, user, edit, live])
  const deleteRefs = toDelete.flatMap((o) => {
    const t = typeOfObject(discovery.data, o)
    return t ? [{ cluster: targetCluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? o.metadata.namespace : undefined, name: o.metadata.name }] : []
  })

  const errors = Object.fromEntries(form.spec.fields.map((f) => [f.name, validateField(f, values[f.name])]))
  const invalid = custom ? !!custom.error || !custom.objects.length : Object.values(errors).some(Boolean)

  // What the user's AccessPolicies won't let them create, checked once the placement is known.
  const denied = useMemo(() => {
    if (invalid || !targetCluster || !discovery.data || !access) return []
    const check = (m: K8sObject, v: typeof verb | "delete") => {
      const t = typeOfObject(discovery.data, m)
      if (!t) return false
      return !can(access, v, { cluster: targetCluster, group: t.group, resource: t.resource, namespace: t.namespaced ? m.metadata?.namespace || "default" : undefined, namespaced: t.namespaced })
    }
    // Objects an edit switches on are created, not patched.
    const verbOf = (i: number) => (steps?.[i].op === "create" ? "create" : verb)
    return [...manifests.filter((m, i) => check(m, verbOf(i))), ...toDelete.filter((m) => check(m, "delete"))]
  }, [manifests, steps, toDelete, discovery.data, access, targetCluster, invalid, verb])

  const set = (name: string, v: unknown) => {
    setValues((s) => {
      const next = { ...s, [name]: v }
      // Changing the cluster invalidates a namespace picked from the old one.
      for (const f of form.spec.fields) if (f.type === "namespace" && f.clusterField === name) next[f.name] = undefined
      return next
    })
    setCreated(undefined)
  }

  const submit = () => {
    setSubmitted(true)
    if (invalid || preview || denied.length) return
    const onSuccess = (objs: K8sObject[]) => {
      setCreated({ cluster: targetCluster, objects: objs })
      toast.success(`${form.spec.title} ${edit ? "updated" : "created"}`, { description: `${objs.length} object${objs.length > 1 ? "s" : ""} in ${targetCluster}` })
      onCreated?.(objs, targetCluster)
    }
    if (!steps) return createMutation.mutate({ cluster: targetCluster, objects: manifests }, { onSuccess })
    const patches: { ref: ObjectRef; patch: Record<string, unknown> }[] = []
    for (const s of steps) {
      if (s.op !== "patch" || !s.patch) continue
      const t = typeOfObject(discovery.data, s.live)
      if (!t) return toast.error(`Saving failed: ${targetCluster} doesn't serve ${s.live.kind}`)
      patches.push({ ref: { cluster: targetCluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? s.live.metadata.namespace : undefined, name: s.live.metadata.name }, patch: s.patch })
    }
    editMutation.mutate(
      {
        cluster: targetCluster,
        patches,
        creates: steps.flatMap((s) => (s.op === "create" ? [s.result] : [])),
        unchanged: steps.flatMap((s) => (s.op === "patch" && !s.patch ? [s.live] : [])),
        prune: deleteRefs,
      },
      { onSuccess },
    )
  }

  const sections = [...new Set(form.spec.fields.map((f) => f.section ?? ""))]
  const yamlText = customYaml ?? manifests.map((m) => stringify(m, { lineWidth: 0 })).join("---\n")
  // Only an edit's manifest takes typing; the Studio's preview shows what the form renders.
  const onYamlChange = edit && !preview ? (v: string) => (setCustomYaml(v), setCreated(undefined)) : undefined
  const yamlNotice = custom && (
    <Alert variant={custom.error ? "destructive" : "default"}>
      <FilePen />
      <AlertTitle>{custom.error ? "The manifest isn't valid YAML" : "Manifest edited by hand"}</AlertTitle>
      <AlertDescription>
        <span className={cn(custom.error && "font-mono text-xs break-words")}>{custom.error ?? "Saving patches the objects to what it says; the fields no longer change it."}</span>
        <Button type="button" variant="outline" size="xs" className="mt-1" onClick={() => setCustomYaml(undefined)}>
          <RotateCcw /> Reset to the form
        </Button>
      </AlertDescription>
    </Alert>
  )

  const fields = (
    <div className="flex flex-col gap-5">
      {sections.map((s) => (
        <fieldset key={s} className="flex flex-col gap-3">
          {s && layout === "full" && <legend className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{s}</legend>}
          <div className={cn("grid gap-3", layout === "full" && "sm:grid-cols-2")}>
            {form.spec.fields
              .filter((f) => (f.section ?? "") === s)
              .map((f) => (
                <div key={f.name} className={cn(WIDE.has(f.type) && "sm:col-span-2")}>
                  <FieldControl
                    field={f}
                    value={values[f.name]}
                    onChange={(v) => set(f.name, v)}
                    error={submitted ? errors[f.name] : undefined}
                    disabled={create.isPending || locked.has(f.name) || !!f.generate || !!custom}
                    // Not in the Studio's preview, where focus belongs to the editor.
                    autoFocus={f.name === focused && !preview}
                    options={{
                      clusters: clusters.map((c) => ({ name: c.metadata.name, environment: c.spec.environment, disabled: c.status?.phase === "Unreachable" })),
                      // A namespace the user may not list namespaces to find is typed instead.
                      namespaces: namespaces.data?.items.map((n) => n.metadata.name) ?? (namespacesForbidden ? [] : undefined),
                      namespacesForbidden,
                      loading: f.type === "cluster" ? clustersLoading : f.type === "namespace" ? namespaces.isFetching : false,
                    }}
                  />
                </div>
              ))}
          </div>
        </fieldset>
      ))}
    </div>
  )

  const feedback = (
    <>
      {denied.length > 0 && (
        <Alert variant="warning">
          <Lock />
          <AlertTitle>Your access policies don't allow this</AlertTitle>
          <AlertDescription>
            You can't {edit ? "change" : "create"} {denied.map((d) => `${d.kind} ${d.metadata?.name || ""}`.trim()).join(", ")} in <span className="font-mono">{targetCluster}</span>
            {denied[0].metadata?.namespace && <> / <span className="font-mono">{denied[0].metadata.namespace}</span></>}.
          </AlertDescription>
        </Alert>
      )}
      {create.isError && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>{edit ? "Saving failed" : "Creation failed"}</AlertTitle>
          <AlertDescription className="font-mono text-xs break-words">{(create.error as Error).message}</AlertDescription>
        </Alert>
      )}
      {toDelete.length > 0 && (
        <Alert variant="warning">
          <TriangleAlert />
          <AlertTitle>Saving also deletes</AlertTitle>
          <AlertDescription>
            <span>
              {toDelete.map((o) => `${o.kind} ${o.metadata.name}`).join(", ")}: created by this form, now switched off.
            </span>
          </AlertDescription>
        </Alert>
      )}
      {created && (
        <Alert variant="success">
          <CircleCheck />
          <AlertTitle>
            {edit ? "Saved" : "Created"} in {created.cluster}
          </AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-0.5">
              {created.objects.map((o) => {
                const { group, version } = parseApiVersion(o.apiVersion)
                const t = discovery.data?.find((x) => x.group === group && x.kind === o.kind)
                return (
                  <li key={`${o.kind}/${o.metadata.name}`}>
                    {t ? (
                      <Link className="font-mono text-xs text-primary hover:underline" to={paths.object({ cluster: created.cluster, group, version, resource: t.resource, namespace: o.metadata.namespace, name: o.metadata.name })}>
                        {o.kind}/{o.metadata.name}
                      </Link>
                    ) : (
                      <span className="font-mono text-xs">{o.kind}/{o.metadata.name}</span>
                    )}
                  </li>
                )
              })}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </>
  )

  const submitBar = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button onClick={submit} disabled={create.isPending || preview || (submitted && (invalid || denied.length > 0))}>
        {edit ? (create.isPending ? "Saving…" : "Save changes") : create.isPending ? "Creating…" : `Create${targetCluster ? ` in ${targetCluster}` : ""}`}
      </Button>
      {preview && <span className="whitespace-nowrap text-xs text-muted-foreground">Preview — submitting is disabled.</span>}
      {submitted && invalid && !custom && <span className="whitespace-nowrap text-xs text-status-critical">Fix the fields marked above.</span>}
    </div>
  )

  if (layout === "compact") {
    return (
      <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())} noValidate>
        {fields}
        {feedback}
        <Collapsible>
          <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ChevronDown className="size-3.5 transition-transform group-data-[state=closed]:-rotate-90" /> Preview YAML ({manifests.length})
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <YamlEditor value={yamlText} onChange={onYamlChange} height="260px" />
            {yamlNotice}
          </CollapsibleContent>
        </Collapsible>
        {submitBar}
      </form>
    )
  }

  return (
    <div className={cn("grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]", fill && "xl:h-full xl:grid-rows-[minmax(0,1fr)]")}>
      {/* Filling, the fields scroll alone; the padding keeps focus rings clear of its edge. */}
      <form className={cn("flex flex-col gap-6", fill && "xl:-m-1 xl:overflow-y-auto xl:p-1")} onSubmit={(e) => (e.preventDefault(), submit())} noValidate>
        {fields}
        {feedback}
        {submitBar}
      </form>
      <aside className={cn("flex min-w-0 flex-col gap-2", fill && "xl:min-h-0")}>
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <DynamicIcon name="file-code" className="size-3.5" />
          {edit ? (
            <span>
              {manifests.length} object{manifests.length === 1 ? "" : "s"} in <span className="font-mono text-foreground">{targetCluster}</span> as saving leaves them: only what changes is patched, the rest is kept. Edit it here too.
            </span>
          ) : (
            <>
              {manifests.length} manifest{manifests.length === 1 ? "" : "s"} for <span className="font-mono text-foreground">{targetCluster || "—"}</span>
            </>
          )}
        </div>
        {fill ? (
          <div className="h-[560px] xl:h-auto xl:min-h-0 xl:flex-1">
            <YamlEditor value={yamlText} onChange={onYamlChange} height="100%" revealChanges className="h-full" />
          </div>
        ) : (
          <YamlEditor value={yamlText} onChange={onYamlChange} height="560px" revealChanges />
        )}
        {yamlNotice}
      </aside>
    </div>
  )
}
