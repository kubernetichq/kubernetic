import { RotateCcw, Save, Trash2, Undo2 } from "lucide-react"
import { useState } from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import { useCan, useCreateResources, useDeleteResource, useUpdateResource } from "@/api/hooks"
import { HUB_CLUSTER, onTheHub } from "@/api/idp"
import type { ClusterObject, TypeRef, Typed } from "@/api/types"
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { customizedReason, isBuiltIn, isCustomized } from "@/lib/k8s"
import { paths } from "@/lib/routing"

/**
 * What every Studio builder does with the object it edits: the saved one
 * (`base`), whether the draft differs from it, and the toolbar's Discard,
 * Reset to built-in and Save, with the notice of what saving may do. Saving a
 * built-in creates the hub's customized copy of it; a customized one resets by
 * deleting that copy, after which it is fetched again as the built-in, and the
 * builder opens on that (its screen keys it by uid). One of the hub's own
 * (no built-in) is deleted from here too, back to the Studio. With `onCreated` the
 * object is new: nothing is saved yet, so Save creates it (`object` names it
 * as it is now) and hands over what was created.
 */
export function useStudioSave<S>({
  type,
  object,
  draft,
  invalid,
  noun,
  plural,
  saved,
  onDiscard,
  onCreated,
}: {
  type: TypeRef
  object: ClusterObject<Typed<S>>
  draft: S
  /** The draft can't be saved as it is (YAML that doesn't parse). */
  invalid?: boolean
  /** What it is, in lowercase: `page`. */
  noun: string
  /** Its kind, plural, as access policies name it: `Pages`. */
  plural: string
  /** What the toast says was saved. */
  saved: string
  onDiscard: (spec: S) => void
  onCreated?: (obj: ClusterObject<Typed<S>>) => void
}) {
  const update = useUpdateResource()
  const create = useCreateResources()
  const [base, setBase] = useState(object)
  const isNew = !!onCreated
  const builtIn = isBuiltIn(base)
  const target = { cluster: HUB_CLUSTER, group: type.group, resource: type.resource, namespaced: false }
  const canUpdate = useCan(builtIn || isNew ? "create" : "update", target)
  const customized = isCustomized(base)
  const canReset = useCan("delete", target)
  const reset = useDeleteResource()
  const [confirmReset, setConfirmReset] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const navigate = useNavigate()
  const name = object.metadata.name
  // Once created, the new object's builder is left for its own: nothing is unsaved.
  const dirty = JSON.stringify(draft) !== JSON.stringify(base.spec) && !create.isSuccess
  const pending = update.isPending || create.isPending

  const manifest = (spec: S) => {
    const { $cluster: _c, $builtIn: _b, ...rest } = isNew ? object : base
    void _c
    void _b
    return { ...rest, spec }
  }

  const save = () =>
    onCreated
      ? create.mutate(
          { cluster: HUB_CLUSTER, objects: [manifest(draft)] },
          {
            onSuccess: ([obj]) => {
              toast.success(saved, { description: "Live for everyone who can see it." })
              onCreated(obj as ClusterObject<Typed<S>>)
            },
            onError: (err) => toast.error("Create failed", { description: (err as Error).message }),
          },
        )
      : update.mutate(
      { cluster: HUB_CLUSTER, object: manifest(draft) },
      {
        onSuccess: (obj) => {
          setBase(obj as ClusterObject<Typed<S>>)
          toast.success(saved, { description: "Live for everyone who can see it." })
        },
        onError: (err) => toast.error("Save failed", { description: (err as Error).message }),
      },
    )
  const doReset = () =>
    reset.mutate(
      { ...type, name, reset: true },
      {
        onSuccess: () => toast.success(`${noun[0].toUpperCase()}${noun.slice(1)} “${name}” reset to built-in`),
        onError: (err) => toast.error("Reset failed", { description: (err as Error).message }),
      },
    )
  // Only once nothing is unsaved (Delete waits for that), so leaving for the Studio doesn't ask.
  const doDelete = () =>
    reset.mutate(
      { ...type, name },
      {
        onSuccess: () => {
          toast.success(`${noun[0].toUpperCase()}${noun.slice(1)} “${name}” deleted`)
          navigate(paths.page("studio"), { replace: true })
        },
        onError: (err) => toast.error("Delete failed", { description: (err as Error).message }),
      },
    )

  const actions = (
    <>
      <Button size="sm" variant="outline" disabled={!dirty} onClick={() => onDiscard(base.spec)}>
        <Undo2 /> Discard
      </Button>
      {customized && (
        <Button size="sm" variant="outline" disabled={!canReset || reset.isPending} onClick={() => setConfirmReset(true)} title={canReset ? customizedReason() : `Your access policies don't allow deleting ${plural}, which resetting does.`}>
          <RotateCcw /> Reset to built-in
        </Button>
      )}
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={`Reset ${noun} ${name} to built-in?`}
        description={`${customizedReason()} ${dirty ? "Your saved changes and the unsaved ones here are lost." : "Your changes are lost."}`}
        confirmLabel="Reset"
        destructive
        onConfirm={() => {
          setConfirmReset(false)
          doReset()
        }}
      />
      {/* A built-in can't be deleted (one customized resets instead); a new one isn't there yet. */}
      {!builtIn && !customized && !isNew && (
        <Button
          size="sm"
          variant="outline"
          disabled={!canReset || dirty || reset.isPending}
          onClick={() => setConfirmDelete(true)}
          title={!canReset ? `Your access policies don't allow deleting ${plural}.` : dirty ? "Save or discard your changes first." : `Delete this ${noun}`}
        >
          <Trash2 /> Delete
        </Button>
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${noun} ${name}?`}
        description={`It is deleted ${onTheHub()}, for everyone, and can't be brought back.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          setConfirmDelete(false)
          doDelete()
        }}
      />
      <Button
        size="sm"
        disabled={!(dirty || isNew) || !canUpdate || pending || create.isSuccess || invalid}
        onClick={save}
        title={canUpdate ? (builtIn ? `Saves a customized copy of this built-in ${noun} ${onTheHub()}` : isNew ? `Creates this ${noun} ${onTheHub()}` : undefined) : `Your access policies don't allow ${builtIn || isNew ? "creating" : "updating"} ${plural}.`}
      >
        <Save /> {pending ? "Saving…" : "Save"}
      </Button>
    </>
  )

  const notice = !canUpdate ? (
    <Alert variant="warning" className="py-2">
      <AlertDescription className="text-xs">
        {isNew
          ? `You can build this ${noun} here, but your access policies don't allow creating ${plural}, so you can't save it.`
          : builtIn
          ? `This ${noun} is built in, and saving it would make a customized copy ${onTheHub()}, which your access policies don't allow. You can experiment here, but not save.`
          : `You can experiment here, but your access policies don't allow saving ${plural}.`}
      </AlertDescription>
    </Alert>
  ) : builtIn ? (
    <Alert className="py-2">
      <AlertDescription className="text-xs">This {noun} ships with Kubernetic Portal. Saving makes a customized copy {onTheHub()}, which you can reset to the built-in from here at any time.</AlertDescription>
    </Alert>
  ) : undefined

  return { base, dirty, manifest, actions, notice }
}
