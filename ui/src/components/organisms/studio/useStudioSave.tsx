import { RotateCcw, Save, Undo2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { useCan, useDeleteResource, useUpdateResource } from "@/api/hooks"
import { HUB_CLUSTER, onTheHub } from "@/api/idp"
import type { ClusterObject, TypeRef, Typed } from "@/api/types"
import { ConfirmDialog } from "@/components/molecules/ConfirmDialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { customizedReason, isBuiltIn, isCustomized } from "@/lib/k8s"

/**
 * What every Studio builder does with the object it edits: the saved one
 * (`base`), whether the draft differs from it, and the toolbar's Discard,
 * Reset to built-in and Save, with the notice of what saving may do. Saving a
 * built-in creates the hub's customized copy of it; a customized one resets by
 * deleting that copy, after which it is fetched again as the built-in, and the
 * builder opens on that (its screen keys it by uid).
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
}) {
  const update = useUpdateResource()
  const [base, setBase] = useState(object)
  const builtIn = isBuiltIn(base)
  const target = { cluster: HUB_CLUSTER, group: type.group, resource: type.resource, namespaced: false }
  const canUpdate = useCan(builtIn ? "create" : "update", target)
  const customized = isCustomized(base)
  const canReset = useCan("delete", target)
  const reset = useDeleteResource()
  const [confirmReset, setConfirmReset] = useState(false)
  const name = object.metadata.name
  const dirty = JSON.stringify(draft) !== JSON.stringify(base.spec)

  const manifest = (spec: S) => {
    const { $cluster: _c, $builtIn: _b, ...rest } = base
    void _c
    void _b
    return { ...rest, spec }
  }

  const save = () =>
    update.mutate(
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
      <Button size="sm" disabled={!dirty || !canUpdate || update.isPending || invalid} onClick={save} title={canUpdate ? (builtIn ? `Saves a customized copy of this built-in ${noun} ${onTheHub()}` : undefined) : `Your access policies don't allow ${builtIn ? "creating" : "updating"} ${plural}.`}>
        <Save /> {update.isPending ? "Saving…" : "Save"}
      </Button>
    </>
  )

  const notice = !canUpdate ? (
    <Alert variant="warning" className="py-2">
      <AlertDescription className="text-xs">
        {builtIn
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
