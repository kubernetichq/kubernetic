import { FileCode } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { metadataOnly } from "@/api/client"
import { useResource, useUpdateResource } from "@/api/hooks"
import { wholeRef, type ClusterObject, type ObjectRef } from "@/api/types"
import { ErrorState } from "@/components/molecules/ErrorState"
import { LargeDialog } from "@/components/molecules/LargeDialog"
import { SecretModeToggle } from "@/components/molecules/SecretModeToggle"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useObjectDraft } from "@/hooks/use-object-draft"
import { isSecret } from "@/lib/path"

function Editor({ obj, onClose }: { obj: ClusterObject; onClose: () => void }) {
  // A snapshot: the object keeps changing underneath, and its resourceVersion
  // makes the save fail with a conflict rather than overwrite those changes.
  const [snapshot] = useState(obj)
  const draft = useObjectDraft(snapshot)
  const update = useUpdateResource()
  const error = draft.error ?? (update.isError ? (update.error as Error).message : undefined)
  const save = () =>
    draft.parsed &&
    update.mutate(
      { cluster: obj.$cluster, object: draft.parsed },
      {
        onSuccess: () => {
          toast.success(`Saved ${obj.kind} ${obj.metadata.name}`, { description: `in ${obj.$cluster}` })
          onClose()
        },
      },
    )
  return (
    <div className="flex h-full flex-col gap-3">
      {isSecret(obj) && <SecretModeToggle mode={draft.mode} onChange={draft.show} editable disabled={!draft.parsed} />}
      {/* Fills the dialog, however large it is. One each way: an undo never brings back the other's text. */}
      <YamlEditor key={draft.mode} value={draft.text} onChange={draft.edit} height="100%" className="min-h-0 flex-1" />
      {error && (
        <Alert variant="destructive">
          <AlertDescription className="max-h-24 overflow-y-auto font-mono text-xs break-words">{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!draft.parsed || update.isPending} onClick={save}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  )
}

/**
 * The editor of an object the screen has by its metadata alone (a Secret),
 * fetched whole for it while the dialog is open: an edit is one of the two
 * places a Secret's values are read (`WHOLE`).
 */
function WholeEditor({ objRef, onClose }: { objRef: ObjectRef; onClose: () => void }) {
  const whole = useResource(wholeRef(objRef))
  if (whole.isPending) return <Skeleton className="h-full" />
  if (whole.isError) return <ErrorState error={whole.error} />
  return <Editor obj={whole.data} onClose={onClose} />
}

/**
 * Edits any object as YAML, in the same large dialog as a form: the way to
 * edit objects no Form created. A Secret opens on its values alone, decoded,
 * all in one text (`lib/secretText.ts`), with its manifest a click away.
 */
export function EditYamlDialog({ obj, objRef, open, onOpenChange }: { obj: ClusterObject; objRef: ObjectRef; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <LargeDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <>
          <FileCode className="size-4" />
          Edit {obj.metadata.name}
        </>
      }
      description={
        <>
          {obj.kind} in <span className="font-mono">{obj.$cluster}</span>
          {obj.metadata.namespace && <> / <span className="font-mono">{obj.metadata.namespace}</span></>}, as YAML. Saving replaces it, and fails if it changed since you opened it.
        </>
      }
      bodyClassName="overflow-hidden"
    >
      {open && (metadataOnly(objRef) ? <WholeEditor objRef={objRef} onClose={() => onOpenChange(false)} /> : <Editor obj={obj} onClose={() => onOpenChange(false)} />)}
    </LargeDialog>
  )
}
