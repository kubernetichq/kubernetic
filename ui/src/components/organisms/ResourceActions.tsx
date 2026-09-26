import { Ellipsis, FileCode, Pencil, RotateCcw, Trash2 } from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "sonner"
import { useAccess, useDeleteResource, usePatchResource, useWhoami } from "@/api/hooks"
import { useFormOf } from "@/api/idpHooks"
import type { ActionSpec, Verb } from "@/api/idp"
import type { ClusterObject, TypeRef } from "@/api/types"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog"
import { FieldControl, validateField } from "@/components/molecules/FieldControl"
import { PermissionGate } from "@/components/molecules/PermissionGate"
import { focusOwningRow } from "@/components/molecules/tableFocus"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { can } from "@/lib/access"
import { BUILT_IN_REASON, CUSTOMIZED_REASON, isBuiltIn, isCustomized, refOf } from "@/lib/k8s"
import { renderDeep, renderString } from "@/lib/template"
import { matchesWhere } from "@/lib/where"
import { EditYamlDialog } from "./EditYamlDialog"
import { ResourceFormDialog } from "./ResourceFormDialog"

export interface ActionTarget extends TypeRef {
  namespaced: boolean
}

type Pending = { kind: "action"; action: ActionSpec } | { kind: "delete" } | { kind: "edit" } | { kind: "yaml" }

function describeError(err: unknown) {
  return (err as Error)?.message ?? String(err)
}

/**
 * The actions a ResourceView offers for an object, plus the built-in edit and
 * delete. Edit opens the ResourceForm that created the object, or the one
 * creating its type (patching what the user changes, so it needs `patch`),
 * else the object's YAML (replaced, so it needs `update`); with a form, the
 * menu offers the YAML too. Actions the user's
 * AccessPolicies don't allow are shown disabled, with the reason.
 */
export function ResourceActions({
  target,
  obj,
  actions,
  only,
  allowDelete = true,
  allowEdit = true,
  variant = "menu",
  onDeleted,
}: {
  target: ActionTarget
  obj: ClusterObject
  actions: ActionSpec[] | undefined
  /** Restricts to these action names (e.g. a table widget's `actions`). */
  only?: string[]
  allowDelete?: boolean
  allowEdit?: boolean
  variant?: "menu" | "buttons"
  onDeleted?: () => void
}) {
  const access = useAccess()
  const user = useWhoami().data?.user
  const patch = usePatchResource()
  const del = useDeleteResource()
  const [pending, setPending] = useState<Pending>()
  const [inputs, setInputs] = useState<Record<string, unknown>>({})
  const [touched, setTouched] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const form = useFormOf(obj)

  const ref = refOf(target, obj)
  const allowed = (verb: Verb) => can(access, verb, { cluster: ref.cluster, group: target.group, resource: target.resource, namespace: ref.namespace, namespaced: target.namespaced })
  const visible = (actions ?? []).filter((a) => (!only || only.includes(a.name)) && matchesWhere(obj, a.when))
  const ctx = (extra: Record<string, unknown> = {}) => ({ ...obj, user, now: new Date().toISOString(), ...extra })

  const run = (action: ActionSpec, values: Record<string, unknown>) => {
    const body = renderDeep(action.patch ?? {}, ctx({ inputs: values }))
    patch.mutate(
      { ref, patch: body },
      {
        onSuccess: () => toast.success(`${action.label}: ${obj.metadata.name}`, { description: `Applied in ${ref.cluster}` }),
        onError: (err) => toast.error(`${action.label} failed`, { description: describeError(err) }),
      },
    )
  }

  const start = (action: ActionSpec) => {
    if (action.inputs?.length) {
      setInputs(Object.fromEntries(action.inputs.map((f) => [f.name, renderDeep(f.default, ctx())])))
      setTouched(false)
      setPending({ kind: "action", action })
    } else if (action.confirm) {
      setPending({ kind: "action", action })
    } else {
      run(action, {})
    }
  }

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
  const canDelete = !builtIn && allowed("delete")
  // One "Edit", two ways in: a form patches only what the user changes in it; without
  // one, the object opens as YAML, and saving that replaces the object (an update).
  const canEdit = canWrite(form ? "patch" : "update")
  const canEditYaml = canWrite("update")
  const editReason = builtIn
    ? `Editing a built-in saves a customized copy on the hub, which needs create on ${target.resource}; your access policies don't allow it.`
    : form
      ? `Editing with the “${form.spec.title}” form needs patch on ${target.resource}, which your access policies don't allow.`
      : `Not created through a form, so it is edited as YAML, which replaces it: that needs update on ${target.resource}, which your access policies don't allow.`
  const deniedReason = builtIn ? BUILT_IN_REASON : undefined
  const deleteLabel = customized ? "Reset to built-in" : "Delete"
  const DeleteIcon = customized ? RotateCcw : Trash2

  const dialogs = (
    <>
      {allowEdit && form && <ResourceFormDialog form={form} edit={obj} editRef={ref} open={pending?.kind === "edit"} onOpenChange={(o) => !o && setPending(undefined)} />}
      {allowEdit && <EditYamlDialog obj={obj} open={pending?.kind === "yaml" || (!form && pending?.kind === "edit")} onOpenChange={(o) => !o && setPending(undefined)} />}
      {pending?.kind === "action" && pending.action.inputs?.length ? (
        <Dialog open onOpenChange={(o) => !o && setPending(undefined)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>
                {pending.action.label} {obj.metadata.name}
              </DialogTitle>
              <DialogDescription>
                {obj.kind} in <span className="font-mono">{ref.cluster}</span>
                {ref.namespace && <> / <span className="font-mono">{ref.namespace}</span></>}
              </DialogDescription>
            </DialogHeader>
            <form
              id="action-form"
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                setTouched(true)
                if (pending.action.inputs!.some((f) => validateField(f, inputs[f.name]))) return
                run(pending.action, inputs)
                setPending(undefined)
              }}
            >
              {pending.action.inputs.map((f) => (
                <FieldControl key={f.name} field={f} value={inputs[f.name]} onChange={(v) => setInputs((s) => ({ ...s, [f.name]: v }))} error={touched ? validateField(f, inputs[f.name]) : undefined} />
              ))}
            </form>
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
        open={pending?.kind === "action" && !pending.action.inputs?.length && !!pending.action.confirm}
        onOpenChange={(o) => !o && setPending(undefined)}
        title={pending?.kind === "action" ? pending.action.label : ""}
        description={pending?.kind === "action" && pending.action.confirm ? String(renderString(pending.action.confirm, ctx())) : undefined}
        confirmLabel={pending?.kind === "action" ? pending.action.label : "Confirm"}
        destructive={pending?.kind === "action" && pending.action.destructive}
        onConfirm={() => {
          if (pending?.kind === "action") run(pending.action, {})
          setPending(undefined)
        }}
      />
      <ConfirmDialog
        open={pending?.kind === "delete"}
        onOpenChange={(o) => !o && setPending(undefined)}
        title={customized ? `Reset ${obj.kind.toLowerCase()} ${obj.metadata.name} to built-in?` : `Delete ${obj.kind.toLowerCase()} ${obj.metadata.name}?`}
        description={
          customized ? (
            <>{CUSTOMIZED_REASON} Your changes are lost.</>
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

  if (variant === "buttons") {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {visible.map((a) => (
          <PermissionGate key={a.name} allowed={canPatch}>
            <Button size="sm" variant="outline" disabled={!canPatch || patch.isPending} onClick={() => start(a)}>
              <DynamicIcon name={a.icon} /> {a.label}
            </Button>
          </PermissionGate>
        ))}
        {allowEdit && (
          <PermissionGate allowed={canEdit} reason={editReason}>
            <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setPending({ kind: "edit" })}>
              <Pencil /> Edit
            </Button>
          </PermissionGate>
        )}
        {allowDelete && (
          <PermissionGate allowed={canDelete} reason={deniedReason}>
            <Button size="sm" variant="outline" className="text-destructive" disabled={!canDelete || del.isPending} onClick={() => setPending({ kind: "delete" })}>
              <DeleteIcon /> {deleteLabel}
            </Button>
          </PermissionGate>
        )}
        {dialogs}
      </div>
    )
  }

  if (!visible.length && !allowDelete && !allowEdit) return null
  return (
    <>
      <DropdownMenu>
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
          // Closing hands the keyboard back to the row, not to the trigger inside it.
          onCloseAutoFocus={(e) => {
            if (focusOwningRow(trigger.current)) e.preventDefault()
          }}
        >
          {visible.map((a) => (
            <DropdownMenuItem key={a.name} disabled={!canPatch} onSelect={() => start(a)}>
              <DynamicIcon name={a.icon} /> {a.label}
            </DropdownMenuItem>
          ))}
          {allowEdit && (
            <>
              {visible.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem disabled={!canEdit} onSelect={() => setPending({ kind: "edit" })}>
                <Pencil /> Edit
              </DropdownMenuItem>
              {form && (
                <DropdownMenuItem disabled={!canEditYaml} onSelect={() => setPending({ kind: "yaml" })}>
                  <FileCode /> Edit YAML
                </DropdownMenuItem>
              )}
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
          {builtIn ? (
            allowDelete && <p className="max-w-64 px-2 py-1.5 text-[11px] text-muted-foreground">{BUILT_IN_REASON}</p>
          ) : (
            ((visible.length > 0 && !canPatch) || (allowDelete && !canDelete)) && <p className="px-2 py-1.5 text-[11px] text-muted-foreground">Some actions are disabled by your access policies.</p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialogs}
    </>
  )
}
