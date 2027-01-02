import { ChevronDown, Ellipsis, Pencil, RotateCcw, Trash2 } from "lucide-react"
import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import { stringify } from "yaml"
import { useAccess, useCreateResources, useDeleteResource, useDiscovery, usePatchResource, useResource, useResourceLists, useWhoami } from "@/api/hooks"
import { useFormOf, useForms } from "@/api/idpHooks"
import { LOCAL_MODE, onTheHub, type ActionSpec, type Verb } from "@/api/idp"
import type { ClusterObject, TypeRef } from "@/api/types"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog"
import { FieldControl, validateField } from "@/components/molecules/FieldControl"
import { SplitButton } from "@/components/molecules/SplitButton"
import { focusOwningRow } from "@/components/molecules/tableFocus"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { can } from "@/lib/access"
import { portalContainer } from "@/lib/frame"
import { type ActionPlan, changesObject, planAction } from "@/lib/actionPlan"
import { useKeyShortcuts, type KeyShortcut } from "@/lib/useKeyShortcut"
import { builtInReason, customizedReason, displayStatus, isBuiltIn, isCustomized, parseApiVersion, refOf, typeOfObject } from "@/lib/k8s"
import { objectOptions, optionsQuery } from "@/lib/options"
import { forwardableOf } from "@/lib/portForward"
import { renderDeep, renderString } from "@/lib/template"
import { matchesWhere } from "@/lib/where"
import { toastCreated } from "./createdToast"
import { EditYamlDialog } from "./EditYamlDialog"
import { PortForwardDialog, PortForwardMenuItem } from "./PortForwardMenuItem"
import { FormDialog } from "./FormDialog"
import { offerToOpen } from "./offerToOpen"

export interface ActionTarget extends TypeRef {
  namespaced: boolean
}

/** An action asked about, at the time it was asked (its `{{now}}`), so what runs is what was shown. */
type Pending = { kind: "action"; action: ActionSpec; now: string } | { kind: "delete" } | { kind: "edit" }

/** A menu item a page adds to an object's actions: `node`, and the key that runs it, if any. */
export interface MoreAction {
  node: ReactNode
  shortcut?: KeyShortcut
}

/** How a key reads beside what it runs: letters as capitals, as on the keyboard. */
export const keyLabel = (key: string) => key.toUpperCase()

const EDIT_KEY = "e"
const DELETE_KEY = "#"

/** Focuses the open dialog's first field, else the dialog itself. */
function focusOpenDialog() {
  const dialog = (portalContainer() ?? document).querySelector<HTMLElement>('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')
  const field = dialog?.querySelector<HTMLElement>("input:not([type=hidden]), textarea, select, [contenteditable=true]")
  ;(field ?? dialog)?.focus()
}

function describeError(err: unknown) {
  return (err as Error)?.message ?? String(err)
}

/**
 * An action dialog's title: the action, and the object it runs on in grey to
 * the right, whose kind, cluster and namespace show on hover. Nothing else in
 * the dialog repeats them.
 */
function ActionTitle({ label, obj, cluster }: { label: string; obj: ClusterObject; cluster: string }) {
  const icon = iconForKind(obj.kind, parseApiVersion(obj.apiVersion).group)
  return (
    <span className="flex min-w-0 items-center justify-between gap-3">
      <span className="shrink-0">{label}</span>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex min-w-0 cursor-pointer items-center gap-1.5 text-sm font-normal text-muted-foreground">
            <DynamicIcon name={icon} className="size-3.5 shrink-0" />
            <span className="truncate">{obj.metadata.name}</span>
          </span>
        </TooltipTrigger>
        {/* Each value on one line, however long (a GKE context's name is). */}
        <TooltipContent className="max-w-none">
          <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1">
            {(
              [
                ["Kind", obj.kind, icon],
                ["Cluster", cluster],
                ["Namespace", obj.metadata.namespace],
                ["Name", obj.metadata.name],
              ] as [string, string | undefined, string?][]
            ).map(([title, value, withIcon]) =>
              value ? (
                <Fragment key={title}>
                  <dt className="text-muted-foreground">{title}</dt>
                  <dd className="flex items-center gap-1.5 font-mono whitespace-nowrap">
                    {withIcon && <DynamicIcon name={withIcon} className="size-3.5" />}
                    {value}
                  </dd>
                </Fragment>
              ) : null,
            )}
          </dl>
        </TooltipContent>
      </Tooltip>
    </span>
  )
}

/**
 * What an action will do, before it runs: the patches or the object it sends,
 * exactly, behind "Show changes", and why it may not run, if it may not.
 */
function ActionChanges({ plan }: { plan: ActionPlan }) {
  const yaml = (v: unknown) => stringify(v, { lineWidth: 0 })
  const first = plan.op === "patch" ? plan.before : []
  // Several patches, in the order they're made, each saying above it what it is of.
  const parts =
    plan.op === "create"
      ? [yaml(plan.manifest)]
      : [
          ...first.map((p) => `# ${p.label}\n${yaml(p.body)}`),
          ...(plan.body ? [`${first.length ? "# Then this object\n" : plan.status ? "# This object\n" : ""}${Object.keys(plan.body).length ? "" : "# Nothing to change: it is that already\n"}${yaml(plan.body)}`] : []),
          ...(plan.status ? [`# ${plan.body ? "Then its status" : first.length ? "Then this object's status" : "Its status"}\n${yaml({ status: plan.status })}`] : []),
        ]
  const text = parts.join("---\n")
  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm">
      {plan.refusal && <p className="text-xs wrap-anywhere text-destructive">{plan.refusal}</p>}
      <Collapsible>
        <CollapsibleTrigger className="group flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ChevronDown className="size-3.5 transition-transform group-data-[state=closed]:-rotate-90" /> Show changes ({plan.op === "create" ? "object to create" : first.length ? `patches of ${first.length + 1} objects` : "patch"})
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <YamlEditor value={text} height="220px" />
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

/**
 * The actions a View offers for an object, plus the built-in edit and
 * delete. Edit opens the Form that created the object, or the one
 * creating its type (patching what the user changes, so it needs `patch`;
 * its manifest can be edited too), else the object's YAML (replaced, so it
 * needs `update`). Actions the user's AccessPolicies don't allow are shown
 * disabled, with the reason. Run locally, anything with ports to forward to
 * (a pod, a Service, a workload: `forwardableOf`) offers "Port forward" first.
 *
 * `buttons`, on an object's page: Edit (or the view's `primary` action, while
 * it is offered and allowed), with the rest behind its chevron,
 * each with its key (`E`, `#`, an action's own `key`, what `more` binds),
 * bound while shown, also with the focus inside `keysWithin`.
 */
export function ResourceActions({
  target,
  obj: given,
  partial,
  actions,
  only,
  allowDelete = true,
  allowEdit = true,
  variant = "menu",
  request,
  more,
  keysWithin,
  onDeleted,
}: {
  target: ActionTarget
  obj: ClusterObject
  /**
   * `obj` is only its metadata and its row's cells (a metadata-only list's):
   * the object is fetched whole when the menu opens, and its actions and
   * edits wait for it, since they read and write the rest.
   */
  partial?: boolean
  actions: ActionSpec[] | undefined
  /** Restricts to these action names (e.g. a table widget's `actions`). */
  only?: string[]
  allowDelete?: boolean
  allowEdit?: boolean
  /** `toggle`: no control of its own, it asks to run the first of `actions` the object is offered each time `request` counts up (`ToggleCell`). */
  variant?: "menu" | "buttons" | "toggle"
  request?: number
  /** With `buttons`: menu items the page adds to the actions (links, a terminal, …), listed first. */
  more?: MoreAction[]
  /** With `buttons`: where the focus may be, even in a dialog (the details panel), for the keys to work. */
  keysWithin?: RefObject<Element | null>
  onDeleted?: () => void
}) {
  const access = useAccess()
  const user = useWhoami().data?.user
  const patch = usePatchResource()
  const create = useCreateResources()
  const del = useDeleteResource()
  const [pending, setPending] = useState<Pending>()
  const [inputs, setInputs] = useState<Record<string, unknown>>({})
  const [touched, setTouched] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  // A table has a menu in every row: its dialogs mount once one is first opened, and stay for their closing animation.
  const [dialogsUsed, setDialogsUsed] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const whole = useResource(partial && (menuOpen || dialogsUsed || variant === "toggle") ? refOf(target, given) : null)
  const obj = partial ? (whole.data ?? given) : given
  // What reads or writes more than the row has waits for the object whole.
  const loading = !!partial && !whole.data
  const form = useFormOf(obj)
  const { forms } = useForms()
  // The Form an action opens (`form`): one the user can't read, or that is gone, offers nothing.
  const formOfAction = (a: ActionSpec) => (a.form ? forms.find((f) => f.metadata.name === a.form!.name) : undefined)
  // The port is on the user's machine: only the portal run locally forwards one.
  const forwardable = LOCAL_MODE ? forwardableOf(obj) : null
  const [forwarding, setForwarding] = useState(false)
  if (!dialogsUsed && (pending || forwarding)) setDialogsUsed(true)
  const forwardItem = forwardable ? <PortForwardMenuItem key="port-forward" forwardable={forwardable} onOther={() => setForwarding(true)} /> : undefined

  const ref = refOf(target, obj)
  const allowed = (verb: Verb) => can(access, verb, { cluster: ref.cluster, group: target.group, resource: target.resource, namespace: ref.namespace, namespaced: target.namespaced })
  const ctx = (extra: Record<string, unknown> = {}) => ({ ...obj, user, now: new Date().toISOString(), ...extra })
  // An action's `when` reads the object whole: until it is here, every action the row may offer, disabled.
  const visible = (actions ?? []).filter((a) => (!only || only.includes(a.name)) && (!a.form || formOfAction(a)) && (loading || matchesWhere(obj, renderDeep(a.when, obj))))
  // What an action creates, or annotates first, discovery says the type of: whether it is namespaced, and what RBAC calls it.
  const types = useDiscovery(visible.some((a) => a.create || a.form || a.before?.length) ? ref.cluster : undefined).data
  // The objects behind what an action's inputs pick, for one that takes something off them.
  const picking = pending?.kind === "action" && pending.action.replace ? (pending.action.inputs ?? []).filter((f) => f.optionsFrom) : []
  const asked = picking.map((f) => ({ field: f, ...optionsQuery(f.optionsFrom!, { values: inputs, object: obj }) })).filter((a) => !a.missing.length)
  const offered = useResourceLists(asked.map((a) => a.query))
  const picked = Object.fromEntries(asked.map(({ field, query }, i) => [field.name, objectOptions(field.optionsFrom!, offered[i]?.data?.items ?? [], query).find((o) => o.value === inputs[field.name])?.obj]))
  const planOf = (action: ActionSpec, values: Record<string, unknown> = {}, now?: string) => planAction(action, obj, ref.cluster, ctx({ inputs: values, picked, ...(now ? { now } : {}) }), types)
  const [running, setRunning] = useState(false)
  const navigate = useNavigate()
  const busy = patch.isPending || create.isPending || running

  const run = async (action: ActionSpec, values: Record<string, unknown>, now: string) => {
    const plan = planOf(action, values, now)
    if (plan.refusal) return void toast.error(`${action.label} refused`, { description: plan.refusal })
    if (plan.op === "create") {
      return void create.mutate(
        { cluster: ref.cluster, objects: [plan.manifest] },
        {
          onSuccess: ([made]) => {
            const type = action.open && typeOfObject(types, made)
            if (type) return void offerToOpen(action, `${action.label}: ${obj.metadata.name}`, { cluster: ref.cluster, group: type.group, version: type.version, resource: type.resource, namespace: made.metadata.namespace, name: made.metadata.name })
            toastCreated({ title: `${action.label}: ${obj.metadata.name}`, description: `Created ${made.kind.toLowerCase()} ${made.metadata.name} in ${ref.cluster}`, cluster: ref.cluster, objects: [made], types, navigate })
          },
          onError: (err) => toast.error(`${action.label} failed`, { description: describeError(err) }),
        },
      )
    }
    // One after the other, the object itself last: one that fails leaves the rest as they were.
    const suspended: string[] = []
    setRunning(true)
    try {
      for (const p of plan.before) {
        const after = await patch.mutateAsync({ ref: p.ref, patch: p.body }).catch((err) => {
          throw new Error(`${p.label}: ${describeError(err)}`)
        })
        if (displayStatus(after) === "Suspended") suspended.push(p.label)
      }
      if (plan.body) await patch.mutateAsync({ ref, patch: plan.body })
      if (plan.status) {
        await patch.mutateAsync({ ref, patch: plan.status, status: true }).catch((err) => {
          throw plan.body ? new Error(`It was changed, but not its status: ${describeError(err)}`) : err
        })
      }
      toast.success(`${action.label}: ${obj.metadata.name}`, {
        description: suspended.length ? `Applied in ${ref.cluster}, but ${suspended.join(" and ")} ${suspended.length > 1 ? "are" : "is"} suspended and won't act on it.` : `Applied in ${ref.cluster}`,
      })
    } catch (err) {
      toast.error(`${action.label} failed`, { description: describeError(err) })
    } finally {
      setRunning(false)
    }
  }

  // Every action asks first, saying what it will change: whoever edits views writes
  // them, and they run as whoever clicks.
  const start = (action: ActionSpec) => {
    if (action.inputs?.length) {
      setInputs(Object.fromEntries(action.inputs.map((f) => [f.name, renderDeep(f.default, ctx())])))
      setTouched(false)
    }
    setPending({ kind: "action", action, now: new Date().toISOString() })
  }

  const answered = useRef(0)
  const failed = whole.error
  useEffect(() => {
    if (variant !== "toggle" || !request || answered.current === request || (loading && !failed)) return
    answered.current = request
    const action = loading ? undefined : visible.find((a) => canRun(a))
    if (action) start(action)
    else toast.error(`${obj.metadata.name} can't be changed`, { description: failed ? describeError(failed) : "None of its actions changes this now, or your access policies don't allow it." })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, request, loading, failed])

  const doDelete = () =>
    del.mutate({ ...ref, reset: isCustomized(obj) }, {
      onSuccess: () => {
        // Reset, the object is still there: the built-in it customized.
        if (isCustomized(obj)) return toast.success(`Reset ${obj.kind.toLowerCase()} ${obj.metadata.name} to built-in`)
        toast.success(`Deleted ${obj.kind.toLowerCase()} ${obj.metadata.name}`, { description: `in ${ref.cluster}` })
        onDeleted?.()
      },
      onError: (err) => toast.error("Delete failed", { description: describeError(err) }),
    })

  // A built-in the IDP serves itself has no copy on the hub to change: changing it
  // creates one (a customization), so it takes `create`. It can't be deleted; a
  // customization can, which resets it to the built-in.
  const builtIn = isBuiltIn(obj)
  const customized = isCustomized(obj)
  const canWrite = (verb: Verb) => allowed(builtIn ? "create" : verb)
  const canPatch = canWrite("patch")
  // The status is a subresource, which RBAC grants apart.
  const canPatchStatus = can(access, "patch", { cluster: ref.cluster, group: target.group, resource: `${target.resource}/status`, namespace: ref.namespace, namespaced: target.namespaced })
  const canPatchFor = (a: ActionSpec) => (!a.status || canPatchStatus) && (canPatch || !changesObject(a, ctx()))
  // One that creates needs `create` on what it creates, and the portal's config to allow it there; one
  // that annotates others first, `patch` on each of them too.
  const refusalOf = (a: ActionSpec) => (a.create || a.before?.length ? planOf(a).refusal : undefined)
  const canRun = (a: ActionSpec) => {
    if (a.form) {
      const t = typeOfObject(types, formOfAction(a)!.spec.resources[0])
      return !!t && can(access, "create", { cluster: ref.cluster, group: t.group, resource: t.resource, namespace: ref.namespace, namespaced: t.namespaced })
    }
    if (!a.create && !a.before?.length) return canPatchFor(a)
    const plan = planOf(a)
    if (plan.op === "patch") {
      return canPatchFor(a) && !plan.refusal && plan.before.every((p) => can(access, "patch", { cluster: p.ref.cluster, group: p.ref.group, resource: p.ref.resource, namespace: p.ref.namespace, namespaced: p.namespaced }))
    }
    const t = !plan.refusal ? typeOfObject(types, plan.manifest) : undefined
    return !!t && can(access, "create", { cluster: ref.cluster, group: t.group, resource: t.resource, namespace: ref.namespace, namespaced: t.namespaced })
  }
  // Planned from the object whole: nothing said of them until it is here.
  const refusals = (loading ? [] : visible).flatMap((a) => {
    const why = refusalOf(a)
    return why ? [`${a.label}: ${why}`] : []
  })
  const someDenied = !loading && visible.some((a) => !canRun(a) && !refusalOf(a))
  const canDelete = !builtIn && allowed("delete")
  // One "Edit", two ways in: a form patches only what the user changes in it; without
  // one, the object opens as YAML, and saving that replaces the object (an update).
  const canEdit = canWrite(form ? "patch" : "update")
  const editReason = builtIn
    ? `Editing a built-in saves a customized copy ${onTheHub()}, which needs create on ${target.resource}; your access policies don't allow it.`
    : form
      ? `Editing with the “${form.spec.title}” form needs patch on ${target.resource}, which your access policies don't allow.`
      : `No form edits it, so it is edited as YAML, which replaces it: that needs update on ${target.resource}, which your access policies don't allow.`
  const deleteLabel = customized ? "Reset to built-in" : "Delete"
  const DeleteIcon = customized ? RotateCcw : Trash2

  // The object page's keys: only while nothing else is pending, so a key never runs behind a dialog.
  const keys = variant === "buttons" && !pending
  useKeyShortcuts(
    keys
      ? [
          { key: EDIT_KEY, run: () => setPending({ kind: "edit" }), enabled: allowEdit && canEdit },
          { key: DELETE_KEY, run: () => setPending({ kind: "delete" }), enabled: allowDelete && canDelete && !del.isPending },
          ...visible.flatMap((a) => (a.key ? [{ key: a.key, run: () => start(a), enabled: canRun(a) && !busy }] : [])),
          ...(more ?? []).flatMap((m) => (m.shortcut ? [m.shortcut] : [])),
        ]
      : [],
    keysWithin,
  )

  const dialogs = dialogsUsed && !loading && (
    <>
      {forwardable && <PortForwardDialog target={forwardable.target} open={forwarding} onOpenChange={setForwarding} />}
      {allowEdit && form && <FormDialog form={form} edit={obj} editRef={ref} open={pending?.kind === "edit"} onOpenChange={(o) => !o && setPending(undefined)} />}
      {allowEdit && !form && <EditYamlDialog obj={obj} objRef={ref} open={pending?.kind === "edit"} onOpenChange={(o) => !o && setPending(undefined)} />}
      {pending?.kind === "action" && pending.action.form && (
        <FormDialog form={formOfAction(pending.action)!} initialValues={renderDeep(pending.action.form.values ?? {}, ctx())} open onOpenChange={(o) => !o && setPending(undefined)} />
      )}
      {pending?.kind === "action" && !pending.action.form && pending.action.inputs?.length ? (
        <Dialog open onOpenChange={(o) => !o && setPending(undefined)}>
          <DialogContent className="sm:max-w-md" showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>
                <ActionTitle label={pending.action.label} obj={obj} cluster={ref.cluster} />
              </DialogTitle>
              <DialogDescription className="sr-only">
                {obj.kind} {obj.metadata.name} in {ref.cluster}
                {ref.namespace && ` / ${ref.namespace}`}
              </DialogDescription>
            </DialogHeader>
            <form
              id="action-form"
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                setTouched(true)
                if (pending.action.inputs!.some((f) => validateField(f, inputs[f.name]))) return
                void run(pending.action, inputs, pending.now)
                setPending(undefined)
              }}
            >
              {pending.action.inputs.map((f) => (
                <FieldControl key={f.name} field={f} value={inputs[f.name]} onChange={(v) => setInputs((s) => ({ ...s, [f.name]: v }))} error={touched ? validateField(f, inputs[f.name]) : undefined} options={{ values: inputs, object: obj }} />
              ))}
            </form>
            {/* Until something is picked to take it from, there is nothing to show. */}
            {(!pending.action.replace || picking.every((f) => picked[f.name])) && (!pending.action.share || pending.action.inputs.every((f) => !validateField(f, inputs[f.name]))) && <ActionChanges plan={planOf(pending.action, inputs, pending.now)} />}
            <DialogFooter>
              <Button variant="outline" onClick={() => setPending(undefined)}>
                Cancel
              </Button>
              <Button type="submit" form="action-form">
                {pending.action.label}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      <ConfirmDialog
        open={pending?.kind === "action" && !pending.action.form && !pending.action.inputs?.length}
        className="data-[size=default]:max-w-[calc(100%-2rem)] data-[size=default]:sm:max-w-md"
        onOpenChange={(o) => !o && setPending(undefined)}
        title={pending?.kind === "action" ? <ActionTitle label={pending.action.label} obj={obj} cluster={ref.cluster} /> : ""}
        description={pending?.kind === "action" && pending.action.confirm ? String(renderString(pending.action.confirm, ctx())) : undefined}
        confirmLabel={pending?.kind === "action" ? pending.action.label : "Confirm"}
        destructive={pending?.kind === "action" && pending.action.destructive}
        onConfirm={() => {
          if (pending?.kind === "action") void run(pending.action, {}, pending.now)
          setPending(undefined)
        }}
      >
        {pending?.kind === "action" && !pending.action.form && !pending.action.inputs?.length && <ActionChanges plan={planOf(pending.action, {}, pending.now)} />}
      </ConfirmDialog>
      <ConfirmDialog
        open={pending?.kind === "delete"}
        onOpenChange={(o) => !o && setPending(undefined)}
        title={customized ? `Reset ${obj.kind.toLowerCase()} ${obj.metadata.name} to built-in?` : `Delete ${obj.kind.toLowerCase()} ${obj.metadata.name}?`}
        description={
          customized ? (
            <>{customizedReason()} Your changes are lost.</>
          ) : (
            <>
              This deletes it from <span className="font-mono">{ref.cluster}</span>
              {ref.namespace && <> in <span className="font-mono">{ref.namespace}</span></>}. Objects it owns are deleted too; a controller may recreate it.
            </>
          )
        }
        confirmLabel={customized ? "Reset" : "Delete"}
        destructive
        onConfirm={() => {
          doDelete()
          setPending(undefined)
        }}
      />
    </>
  )

  if (variant === "toggle") return dialogs || null

  if (variant === "buttons") {
    // One main action, Edit unless the object waits for one of its own (`primary`), and the rest behind its chevron, in groups: what the page adds
    // (`more`) and a port forward, the view's actions, the other way to edit, then delete.
    const primary = visible.find((a) => a.primary && !loading && canRun(a))
    const rest = visible.filter((a) => a !== primary)
    const first = [...(more ?? []).map((m, i) => <Fragment key={i}>{m.node}</Fragment>), ...(forwardItem ? [forwardItem] : [])]
    const groups = [
      first.length ? first : undefined,
      rest.length || (primary && allowEdit)
        ? [...rest.map((a) => (
            <DropdownMenuItem key={a.name} disabled={!canRun(a) || busy} onSelect={() => start(a)}>
              <DynamicIcon name={a.icon} /> {a.label}
              {a.key && <DropdownMenuShortcut>{keyLabel(a.key)}</DropdownMenuShortcut>}
            </DropdownMenuItem>
          )), ...(primary && allowEdit ? [
            <DropdownMenuItem key="$edit" disabled={!canEdit} onSelect={() => setPending({ kind: "edit" })}>
              <Pencil /> Edit
              <DropdownMenuShortcut>{keyLabel(EDIT_KEY)}</DropdownMenuShortcut>
            </DropdownMenuItem>,
          ] : [])]
        : undefined,
      allowDelete ? (
        <DropdownMenuItem key="delete" variant="destructive" disabled={!canDelete || del.isPending} onSelect={() => setPending({ kind: "delete" })}>
          <DeleteIcon /> {deleteLabel}
          <DropdownMenuShortcut>{DELETE_KEY}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ) : undefined,
    ].filter((g) => g !== undefined)
    const notes = [
      allowEdit && !canEdit ? editReason : undefined,
      ...refusals,
      builtIn ? (allowDelete ? builtInReason() : undefined) : someDenied || (allowDelete && !canDelete) ? "Some actions are disabled by your access policies." : undefined,
    ].filter(Boolean)
    const menu = (
      <>
        {groups.map((g, i) => (
          <Fragment key={i}>
            {i > 0 && <DropdownMenuSeparator />}
            {g}
          </Fragment>
        ))}
        {notes.map((n) => (
          <p key={n} className="max-w-64 px-2 py-1.5 text-[11px] text-muted-foreground">
            {n}
          </p>
        ))}
      </>
    )
    return (
      <>
        {primary ? (
          <SplitButton variant="default" menu={menu} menuLabel={`More actions for ${obj.metadata.name}`} tooltip={{ children: primary.label, shortcut: primary.key && keyLabel(primary.key) }}>
            <button type="button" disabled={busy} onClick={() => start(primary)}>
              <DynamicIcon name={primary.icon} /> {primary.label}
            </button>
          </SplitButton>
        ) : allowEdit ? (
          <SplitButton menu={menu} menuLabel={`More actions for ${obj.metadata.name}`} tooltip={canEdit ? { children: "Edit", shortcut: keyLabel(EDIT_KEY) } : editReason}>
            <button type="button" disabled={!canEdit} onClick={() => setPending({ kind: "edit" })}>
              <Pencil /> Edit
            </button>
          </SplitButton>
        ) : (
          groups.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline">
                  Actions <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                {menu}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        )}
        {dialogs}
      </>
    )
  }

  if (!visible.length && !allowDelete && !allowEdit && !forwardable) return null
  return (
    <>
      <DropdownMenu onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          {/* Not a tab stop: in a table the rows are what Tab walks, and the menu opens with A. */}
          <Button ref={trigger} tabIndex={-1} variant="ghost" size="icon-xs" aria-label={`Actions for ${obj.metadata.name}`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        {/* Below the details panel (z-50): a row's menu must not float over the panel it opened. */}
        <DropdownMenuContent
          align="end"
          className="z-40 min-w-40"
          // Closing hands the keyboard back to the row, not to the trigger inside it; unless
          // what was picked opened a dialog. The menu held on to the focus as the dialog
          // opened, so it goes to the dialog's first field now.
          onCloseAutoFocus={(e) => {
            if (pending || forwarding) {
              e.preventDefault()
              focusOpenDialog()
            } else if (focusOwningRow(trigger.current)) e.preventDefault()
          }}
        >
          {forwardItem && (
            <>
              {forwardItem}
              {(visible.length > 0 || allowEdit || allowDelete) && <DropdownMenuSeparator />}
            </>
          )}
          {visible.map((a) => (
            <DropdownMenuItem key={a.name} disabled={loading || !canRun(a)} onSelect={() => start(a)}>
              <DynamicIcon name={a.icon} /> {a.label}
            </DropdownMenuItem>
          ))}
          {allowEdit && (
            <>
              {visible.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem disabled={loading || !canEdit} onSelect={() => setPending({ kind: "edit" })}>
                <Pencil /> Edit
              </DropdownMenuItem>
            </>
          )}
          {allowDelete && (
            <>
              {visible.length > 0 && !allowEdit && <DropdownMenuSeparator />}
              <DropdownMenuItem variant="destructive" disabled={!canDelete} onSelect={() => setPending({ kind: "delete" })}>
                <DeleteIcon /> {deleteLabel}
              </DropdownMenuItem>
            </>
          )}
          {allowEdit && !canEdit && <p className="max-w-64 px-2 py-1.5 text-[11px] text-muted-foreground">{editReason}</p>}
          {refusals.map((n) => (
            <p key={n} className="max-w-64 px-2 py-1.5 text-[11px] text-muted-foreground">
              {n}
            </p>
          ))}
          {builtIn ? (
            allowDelete && <p className="max-w-64 px-2 py-1.5 text-[11px] text-muted-foreground">{builtInReason()}</p>
          ) : (
            (someDenied || (allowDelete && !canDelete)) && <p className="px-2 py-1.5 text-[11px] text-muted-foreground">Some actions are disabled by your access policies.</p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  )
}
