import { useState } from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import { parseAllDocuments, stringify } from "yaml"
import { useCreateResources, useDiscovery } from "@/api/hooks"
import { useClusters } from "@/api/idpHooks"
import type { K8sObject, ResourceType } from "@/api/types"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { SelectField } from "@/components/molecules/SelectField"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { glob } from "@/lib/access"
import { apiVersionOf, parseApiVersion } from "@/lib/k8s"
import { paths } from "@/lib/routing"
import { toastCreated } from "./createdToast"

function skeleton(t: ResourceType, namespace?: string): string {
  const obj: Record<string, unknown> = {
    apiVersion: apiVersionOf(t.group, t.version),
    kind: t.kind,
    metadata: { name: `my-${t.kind.toLowerCase()}`, ...(t.namespaced ? { namespace: namespace || "default" } : {}) },
    spec: {},
  }
  return stringify(obj)
}

/**
 * The escape hatch for any type without a Form: write the manifest.
 * `cluster` may be a glob (a fleet-wide list); the user then picks one of its clusters.
 * Opened by whoever renders it (a button, a menu's item); it starts afresh each time it opens.
 */
export function CreateFromYamlDialog({
  cluster,
  type,
  namespace,
  open,
  onOpenChange,
}: {
  cluster: string
  type: ResourceType
  namespace?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {/* Mounted only while open, so the skeleton and the last result start over each time. */}
        <CreateFromYaml listCluster={cluster} type={type} namespace={namespace} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function CreateFromYaml({ listCluster, type, namespace, close }: { listCluster: string; type: ResourceType; namespace?: string; close: () => void }) {
  const fanOut = listCluster.includes("*")
  const { clusters: all } = useClusters()
  const choices = all.filter((c) => glob(listCluster, c.metadata.name) && c.status?.phase !== "Unreachable")
  const [picked, setPicked] = useState<string>()
  const cluster = fanOut ? (picked ?? choices[0]?.metadata.name ?? "") : listCluster
  const [text, setText] = useState(() => skeleton(type, namespace))
  const create = useCreateResources()
  const types = useDiscovery(cluster || undefined).data
  const navigate = useNavigate()
  let objects: K8sObject[] = []
  let parseError: string | undefined
  try {
    objects = parseAllDocuments(text).map((d) => {
      if (d.errors.length) throw d.errors[0]
      return d.toJS() as K8sObject
    }).filter(Boolean)
  } catch (e) {
    parseError = (e as Error).message
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Create {type.kind}</DialogTitle>
        <DialogDescription>
          Applied to <span className="font-mono">{cluster}</span>. Separate several objects with <code>---</code>.
        </DialogDescription>
      </DialogHeader>
      {fanOut && (
        <SelectField
          label="Cluster"
          className="w-64"
          value={cluster}
          onChange={setPicked}
          options={choices.map((c) => ({ value: c.metadata.name, label: <ClusterBadge name={c.metadata.name} environment={c.spec.environment} /> }))}
        />
      )}
      <YamlEditor value={text} onChange={setText} height="360px" />
      {(parseError || create.isError) && (
        <Alert variant="destructive">
          <AlertDescription className="font-mono text-xs break-words">{parseError ?? (create.error as Error).message}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={!!parseError || !objects.length || !cluster || create.isPending}
          onClick={() =>
            create.mutate(
              { cluster, objects },
              {
                onSuccess: (created) => {
                  close()
                  const title = `Created ${created.length} object${created.length > 1 ? "s" : ""} in ${cluster}`
                  const first = created[0]
                  // One of the list's type opens by itself; anything else is a click away.
                  if (created.length > 1 || first.kind !== type.kind || parseApiVersion(first.apiVersion).group !== type.group) return toastCreated({ title, cluster, objects: created, types, main: type, navigate })
                  toast.success(title)
                  navigate(paths.object({ cluster, group: type.group, version: type.version, resource: type.resource, namespace: first.metadata.namespace, name: first.metadata.name }))
                },
              },
            )
          }
        >
          {create.isPending ? "Creating…" : "Create"}
        </Button>
      </DialogFooter>
    </>
  )
}
