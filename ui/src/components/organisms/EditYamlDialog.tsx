import { useState } from "react"
import { toast } from "sonner"
import { parse, stringify } from "yaml"
import { useUpdateResource } from "@/api/hooks"
import type { ClusterObject, K8sObject } from "@/api/types"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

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
    <>
      <YamlEditor value={draft} onChange={setDraft} height="420px" />
      {(parseError || update.isError) && (
        <Alert variant="destructive">
          <AlertDescription className="font-mono text-xs break-words">{parseError ?? (update.error as Error).message}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!!parseError || update.isPending} onClick={save}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </>
  )
}

/** Edits any object as YAML: the escape hatch for objects no ResourceForm created. */
export function EditYamlDialog({ obj, open, onOpenChange }: { obj: ClusterObject; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            Edit {obj.kind.toLowerCase()} {obj.metadata.name} as YAML
          </DialogTitle>
          <DialogDescription>
            Replaces the object in <span className="font-mono">{obj.$cluster}</span>
            {obj.metadata.namespace && <> / <span className="font-mono">{obj.metadata.namespace}</span></>}. Fails if it changed since you opened it.
          </DialogDescription>
        </DialogHeader>
        {open && <Editor obj={obj} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}
