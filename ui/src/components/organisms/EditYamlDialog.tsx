import { FileCode } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { parse, stringify } from "yaml"
import { metadataOnly } from "@/api/client"
import { useResource, useUpdateResource } from "@/api/hooks"
import { wholeRef, type ClusterObject, type K8sObject, type ObjectRef } from "@/api/types"
import { ErrorState } from "@/components/molecules/ErrorState"
import { LargeDialog } from "@/components/molecules/LargeDialog"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

/** The object as a user would `kubectl get -o yaml` it: no client-side fields. */
export function objectYaml(obj: ClusterObject): string {
  const { $cluster: _c, $builtIn: _b, ...rest } = obj
  void _c
  void _b
  return stringify(rest, { lineWidth: 0 })
}

function Editor({ obj, onClose }: { obj: ClusterObject; onClose: () => void }) {
  // A snapshot: the object keeps changing underneath, and its resourceVersion
  // makes the save fail with a conflict rather than overwrite those changes.
  const [draft, setDraft] = useState(() => objectYaml(obj))
  const update = useUpdateResource()
  let parsed: K8sObject | undefined
  let parseError: string | undefined
  try {
    parsed = parse(draft)
  } catch (e) {
    parseError = (e as Error).message
  }
  const save = () =>
    parsed &&
    update.mutate(
      { cluster: obj.$cluster, object: parsed },
      {
        onSuccess: () => {
          toast.success(`Saved ${obj.kind} ${obj.metadata.name}`, { description: `in ${obj.$cluster}` })
          onClose()
        },
      },
    )
  return (
    <div className="flex h-full flex-col gap-3">
      {/* Fills the dialog, however large it is. */}
      <YamlEditor value={draft} onChange={setDraft} height="100%" className="min-h-0 flex-1" />
      {(parseError || update.isError) && (
        <Alert variant="destructive">
          <AlertDescription className="max-h-24 overflow-y-auto font-mono text-xs break-words">{parseError ?? (update.error as Error).message}</AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!!parseError || update.isPending} onClick={save}>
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
 * edit objects no Form created.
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
