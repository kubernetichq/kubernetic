import { Check, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, FilePen, Lock, RotateCcw, TriangleAlert } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import { Link, useNavigate } from "react-router"
import { toast } from "sonner"
import { parseAllDocuments, stringify } from "yaml"
import { useAccess, useCreateResources, useDiscovery, useEditResources, useResourceList, useWhoami } from "@/api/hooks"
import { useClusters } from "@/api/idpHooks"
import { useScopeControls } from "@/app/scope"
import type { FieldSpec, Form } from "@/api/idp"
import type { ClusterObject, K8sObject, ObjectRef } from "@/api/types"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { FieldControl, validateField, WIDE } from "@/components/molecules/FieldControl"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { can } from "@/lib/access"
import { planEdit, planYamlEdit } from "@/lib/formEdit"
import { dropSwitchedOff, FORM_ANNOTATION, isEnabled, parsedValues, placementFields, prunable } from "@/lib/formValues"
import { formSteps } from "@/lib/formSteps"
import { parseApiVersion, typeOfObject } from "@/lib/k8s"
import { emptySealedValue, sealedOutput, type SealedValue } from "@/lib/seal"
import { singleNamespace } from "@/lib/names"
import { paths } from "@/lib/routing"
import { renderDeep, renderString } from "@/lib/template"
import { toastCreated } from "./createdToast"
import { useItemsFrom } from "./useItemsFrom"
import { useSealing } from "./useSealing"
import { useOpeningFocus } from "@/lib/useOpeningFocus"
import { cn } from "@/lib/utils"
import { matchesWhere } from "@/lib/where"
import { randomUUID } from "@/lib/uuid"

type Values = Record<string, unknown>

/** Renders each of a form's manifest templates, its own `$when` included. */
function renderTemplates(form: Form, ctx: Record<string, unknown>): K8sObject[] {
  return form.spec.resources.map((tpl) => dropSwitchedOff(renderDeep(tpl, ctx)))
}

/** A manifest edited by hand: its documents, or why it doesn't parse. */
function parseManifests(text: string): { objects: K8sObject[]; error?: string } {
  const docs = parseAllDocuments(text)
  const error = docs.flatMap((d) => d.errors)[0]?.message
  if (error) return { objects: [], error }
  return { objects: docs.map((d) => d.toJS() as unknown).filter((o): o is K8sObject => !!o && typeof o === "object") }
}

/** A rendered template as it is applied: stamped with the form's name, so the object can be edited with it later. */
function stamp(form: Form, { $when: _w, ...rest }: K8sObject): K8sObject {
  return { ...rest, metadata: { ...rest.metadata, annotations: { ...rest.metadata?.annotations, [FORM_ANNOTATION]: form.metadata.name } } } as K8sObject
}

/** The manifests a form applies: templates whose `$when` is falsy dropped, each stamped. */
export function renderManifests(form: Form, ctx: Record<string, unknown>): K8sObject[] {
  return renderTemplates(form, ctx)
    .filter(isEnabled)
    .map((m) => stamp(form, m))
}

/**
 * Runs a Form: fields → validated values → rendered manifests →
 * created in the target cluster. The YAML preview is exactly what is applied.
 *
 * With `edit` (an object this form created), submitting patches the objects
 * with only what the user changed (`planEdit`), so fields the form doesn't
 * manage, and changes made by hand since, survive; the preview shows the
 * objects as saving leaves them, and can be edited itself (`planYamlEdit`). It creates what the edit switches on and
 * deletes the objects it created that are now switched off. `initialValues`
 * and `live` come from `useFormEditValues`.
 */
export function FormRunner({
  form,
  layout = "full",
  fill = false,
  preview = false,
  initialValues,
  edit,
  live,
  step: startStep,
  onCreated,
}: {
  form: Form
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
  /** Where the form has `steps`: the name of the one it opens at (the Studio's, at the field it edits). */
  step?: string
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
        // Values to seal are typed here: none come from a link, nor from the form's own defaults.
        if (f.type === "sealed") return [f.name, edit && given ? given : emptySealedValue()]
        if (given === undefined) return [f.name, f.type === "cluster" || f.type === "namespace" ? placement[f.type] : renderDeep(f.default, { user })]
        return [f.name, f.type === "number" ? Number(given) : f.type === "boolean" ? given === true || given === "true" : given]
      }),
    )
  })
  const [values, setValues] = useState<Values>(initial)
  const locked = useMemo(() => (edit ? placementFields(form) : new Set<string>()), [form, edit])
  const steps = useMemo(() => formSteps(form), [form])
  const [at, setAt] = useState(() => Math.max(0, steps.findIndex((s) => s.step?.name === startStep)))
  const current = steps[Math.min(at, steps.length - 1)]
  const last = at >= steps.length - 1
  // Steps whose Next was pressed: their fields show what's wrong, as all do once submitted.
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set())
  // Moved to another step, its first field takes the typing, as the autofocus one does on opening.
  const [moved, setMoved] = useState(false)
  const typable = (f: FieldSpec) => (f.type === "text" || f.type === "number" || f.type === "textarea") && !locked.has(f.name) && !f.generate
  const [submitted, setSubmitted] = useState(false)
  const navigate = useNavigate()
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

  // What everything below is rendered from: in place of values to seal, what they are sealed as.
  const sealing = useSealing(form, values, user)
  const rendered = useMemo(() => parsedValues(form, sealing.rendered), [form, sealing.rendered])
  const ctx = { values: rendered, user }
  useItemsFrom(form.spec.fields, rendered, (filled) => setValues((s) => ({ ...s, ...filled })))
  // Asked now: its `when` holds, and a list of another object's entries has some.
  const isAsked = (f: FieldSpec) => matchesWhere(rendered, f.when) && (!f.itemsFrom || (Array.isArray(values[f.name]) && (values[f.name] as unknown[]).length > 0))
  // The first field marked autofocus that can take typing; a locked one (editing) can't.
  const autofocus = current.fields.find((f) => f.autofocus && typable(f))
  // Opening a new one, a required field before it that is still empty comes first: a namespace the top bar doesn't say.
  const unfilled = autofocus && !edit && !moved ? current.fields.slice(0, current.fields.indexOf(autofocus)).find((f) => f.required && !f.generate && isAsked(f) && (values[f.name] ?? "") === "") : undefined
  const focused = (unfilled ?? autofocus ?? (moved ? current.fields.find(typable) : undefined))?.name
  const root = useRef<HTMLFormElement>(null)
  useOpeningFocus(root, autofocus && !edit && !moved && !preview ? `field-${focused}` : undefined)
  const targetCluster = String(renderString(form.spec.cluster, ctx) ?? "")
  const discovery = useDiscovery(targetCluster || undefined)
  // Editing: each template rendered now and as the form opened, against the objects it created.
  const planned = useMemo(() => {
    if (!edit) return undefined
    const now = renderTemplates(form, { values: rendered, user })
    const opened = Object.fromEntries(form.spec.fields.map((f) => [f.name, f.type === "sealed" ? sealedOutput(initial[f.name] as SealedValue, () => undefined) : initial[f.name]]))
    const base = renderTemplates(form, { values: parsedValues(form, opened), user })
    const on = now.flatMap((m, i) => (isEnabled(m) ? [i] : []))
    return planEdit(
      on.map((i) => stamp(form, now[i])),
      on.map((i) => (isEnabled(base[i]) ? stamp(form, base[i]) : undefined)),
      on.map((i) => live?.[i]),
    )
  }, [edit, form, rendered, initial, user, live])
  // Editing: the manifest edited by hand, which is then what's saved (still as patches of the
  // live objects). The fields lock, as changing them would render over it; Reset drops it.
  const [customYaml, setCustomYaml] = useState<string>()
  const custom = useMemo(() => (customYaml === undefined ? undefined : parseManifests(customYaml)), [customYaml])
  const plan = useMemo(() => (planned && custom ? planYamlEdit(custom.objects, planned) : planned), [planned, custom])
  // What the preview shows and access is checked on: in an edit, the objects as saving leaves them.
  const manifests = useMemo(() => plan?.map((s) => s.result) ?? renderManifests(form, { values: rendered, user }), [plan, form, rendered, user])
  // Editing: what the form created that the new values switch off, e.g. the Service once "expose" is off.
  const toDelete = useMemo(() => (edit && live ? prunable(form, renderTemplates(form, { values: rendered, user }), live) : []), [form, rendered, user, edit, live])
  const deleteRefs = toDelete.flatMap((o) => {
    const t = typeOfObject(discovery.data, o)
    return t ? [{ cluster: targetCluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? o.metadata.namespace : undefined, name: o.metadata.name }] : []
  })

  const errors = Object.fromEntries(form.spec.fields.map((f) => [f.name, !isAsked(f) ? undefined : validateField(f, values[f.name]) ?? (f.type === "sealed" ? sealing.problem : undefined)]))
  const invalid = custom ? !!custom.error || !custom.objects.length : Object.values(errors).some(Boolean)
  // Hand-edited YAML locks the fields, so then no step holds anything back.
  const unsealed = !custom && sealing.pending
  const stepInvalid = (i: number) => !custom && steps[i].fields.some((f) => errors[f.name])
  const goTo = (i: number) => (setAt(i), setMoved(true))
  // A step further on opens only once those before it are filled in right; one before always does.
  const reachable = (i: number) => i <= at || steps.slice(0, i).every((_, j) => !stepInvalid(j))
  const next = () => {
    setChecked((c) => new Set(c).add(at))
    if (!stepInvalid(at)) goTo(at + 1)
  }

  // What the user's AccessPolicies won't let them create, checked once the placement is known.
  const denied = useMemo(() => {
    if (invalid || !targetCluster || !discovery.data || !access) return []
    const check = (m: K8sObject, v: typeof verb | "delete") => {
      const t = typeOfObject(discovery.data, m)
      if (!t) return false
      return !can(access, v, { cluster: targetCluster, group: t.group, resource: t.resource, namespace: t.namespaced ? m.metadata?.namespace || "default" : undefined, namespaced: t.namespaced })
    }
    // Objects an edit switches on are created, not patched.
    const verbOf = (i: number) => (plan?.[i].op === "create" ? "create" : verb)
    return [...manifests.filter((m, i) => check(m, verbOf(i))), ...toDelete.filter((m) => check(m, "delete"))]
  }, [manifests, plan, toDelete, discovery.data, access, targetCluster, invalid, verb])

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
    // What's wrong may be on another step: it opens there.
    const wrong = steps.findIndex((_, i) => stepInvalid(i))
    if (wrong >= 0 && wrong !== at) goTo(wrong)
    // A manifest edited by hand is saved as it says, whatever the fields hold.
    if (invalid || preview || denied.length || unsealed) return
    const onSuccess = (objs: K8sObject[]) => {
      setCreated({ cluster: targetCluster, objects: objs })
      const description = `${objs.length} object${objs.length > 1 ? "s" : ""} in ${targetCluster}`
      if (edit) toast.success(`${form.spec.title} updated`, { description })
      else toastCreated({ title: `${form.spec.title} created`, description, cluster: targetCluster, objects: objs, types: discovery.data, main: form.spec.target, navigate })
      onCreated?.(objs, targetCluster)
    }
    if (!plan) return createMutation.mutate({ cluster: targetCluster, objects: manifests }, { onSuccess })
    const patches: { ref: ObjectRef; patch: Record<string, unknown> }[] = []
    for (const s of plan) {
      if (s.op !== "patch" || !s.patch) continue
      const t = typeOfObject(discovery.data, s.live)
      if (!t) return toast.error(`Saving failed: ${targetCluster} doesn't serve ${s.live.kind}`)
      patches.push({ ref: { cluster: targetCluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? s.live.metadata.namespace : undefined, name: s.live.metadata.name }, patch: s.patch })
    }
    editMutation.mutate(
      {
        cluster: targetCluster,
        patches,
        creates: plan.flatMap((s) => (s.op === "create" ? [s.result] : [])),
        unchanged: plan.flatMap((s) => (s.op === "patch" && !s.patch ? [s.live] : [])),
        prune: deleteRefs,
      },
      { onSuccess },
    )
  }

  const askedNow = current.fields.filter(isAsked)
  const sections = [...new Set(askedNow.map((f) => f.section ?? ""))]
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

  const stepper = steps.length > 1 && (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-2" aria-label="Steps">
        {steps.map((s, i) => {
          const wrong = (submitted || checked.has(i)) && stepInvalid(i)
          const done = i < at && !stepInvalid(i)
          return (
            <li key={s.step?.name ?? i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3.5 text-muted-foreground/60" aria-hidden />}
              <button
                type="button"
                tabIndex={0}
                onClick={() => goTo(i)}
                disabled={!reachable(i) || create.isPending}
                aria-current={i === at ? "step" : undefined}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
                  i === at && "text-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px] tabular-nums",
                    i === at && "border-primary bg-primary text-primary-foreground",
                    done && "border-primary text-primary",
                    wrong && "border-status-critical bg-transparent text-status-critical",
                  )}
                >
                  {wrong ? <TriangleAlert className="size-3" /> : done ? <Check className="size-3" /> : i + 1}
                </span>
                {/* Compact, only the step at hand is named: the rest are numbers. */}
                <span className={cn(layout === "compact" && i !== at && "sr-only")}>{s.step?.title}</span>
              </button>
            </li>
          )
        })}
      </ol>
      {current.step?.description && <p className="text-sm text-muted-foreground">{current.step.description}</p>}
    </div>
  )

  const fields = (
    <div className="flex flex-col gap-5">
      {stepper}
      {sections.map((s) => (
        <fieldset key={s} className="flex flex-col gap-3">
          {s && layout === "full" && <legend className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{s}</legend>}
          <div className={cn("grid gap-3", layout === "full" && "sm:grid-cols-2")}>
            {askedNow
              .filter((f) => (f.section ?? "") === s)
              .map((f) => (
                <div key={f.name} className={cn(WIDE.has(f.type) && "sm:col-span-2")}>
                  <FieldControl
                    field={f}
                    value={values[f.name]}
                    onChange={(v) => set(f.name, v)}
                    error={submitted || checked.has(at) ? errors[f.name] : undefined}
                    disabled={create.isPending || locked.has(f.name) || !!f.generate || !!custom}
                    // Not in the Studio's preview, where focus belongs to the editor.
                    autoFocus={f.name === focused && !preview}
                    options={{
                      clusters: clusters.map((c) => ({ name: c.metadata.name, environment: c.spec.environment, disabled: c.status?.phase === "Unreachable" })),
                      // A namespace the user may not list namespaces to find is typed instead.
                      namespaces: namespaces.data?.items.map((n) => n.metadata.name) ?? (namespacesForbidden ? [] : undefined),
                      namespacesForbidden,
                      loading: f.type === "cluster" ? clustersLoading : f.type === "namespace" ? namespaces.isFetching : false,
                      values: rendered,
                      sealing: sealing.state,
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

  const saveLabel = edit ? (create.isPending ? "Saving…" : "Save changes") : create.isPending ? "Creating…" : `Create${targetCluster ? ` in ${targetCluster}` : ""}`
  const submitBar = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {at > 0 && (
        <Button type="button" variant="outline" onClick={() => goTo(at - 1)} disabled={create.isPending}>
          <ChevronLeft /> Back
        </Button>
      )}
      {/* Until the last step, Enter goes on (the form's submit is Next there). */}
      {!last && (
        <Button type="submit" variant={edit ? "outline" : "default"} disabled={create.isPending}>
          Next <ChevronRight />
        </Button>
      )}
      {/* Editing, every step saves: a change is usually to one of them. */}
      {(last || edit) && (
        <Button type={last ? "submit" : "button"} onClick={last ? undefined : submit} disabled={create.isPending || preview || (submitted && unsealed) || (submitted && (invalid || denied.length > 0))}>
          {saveLabel}
        </Button>
      )}
      {steps.length > 1 && (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          Step {at + 1} of {steps.length}
        </span>
      )}
      {preview && <span className="whitespace-nowrap text-xs text-muted-foreground">Preview — submitting is disabled.</span>}
      {(submitted || checked.has(at)) && stepInvalid(at) && <span className="whitespace-nowrap text-xs text-status-critical">Fix the fields marked above.</span>}
    </div>
  )

  if (layout === "compact") {
    return (
      <form ref={root} className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), last ? submit() : next())} noValidate>
        {fields}
        {feedback}
        <Collapsible>
          <CollapsibleTrigger tabIndex={0} className="group flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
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
      <form ref={root} className={cn("flex flex-col gap-6", fill && "xl:-m-1 xl:overflow-y-auto xl:p-1")} onSubmit={(e) => (e.preventDefault(), last ? submit() : next())} noValidate>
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
              {manifests.length} manifest{manifests.length === 1 ? "" : "s"} for <span className="font-mono text-foreground">{targetCluster || "-"}</span>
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
