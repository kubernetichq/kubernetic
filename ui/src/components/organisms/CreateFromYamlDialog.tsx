import { FilePlus2 } from "lucide-react"
import { useState } from "react"
import { useNavigate } from "react-router"
import { toast } from "sonner"
import { parseAllDocuments, stringify } from "yaml"
import { useCreateResources } from "@/api/hooks"
import { useClusters } from "@/api/idpHooks"
import type { K8sObject, ResourceType } from "@/api/types"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { SelectField } from "@/components/molecules/SelectField"
import { YamlEditor } from "@/components/molecules/YamlEditor"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { glob } from "@/lib/access"
import { apiVersionOf } from "@/lib/k8s"
import { paths } from "@/lib/routing"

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
 * The escape hatch for any type without a ResourceForm: write the manifest.
 * `cluster` may be a glob (a fleet-wide list); the user then picks one of its clusters.
 */
export function CreateFromYamlDialog({ cluster: listCluster, type, namespace, disabled }: { cluster: string; type: ResourceType; namespace?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const fanOut = listCluster.includes("*")
  const { clusters: all } = useClusters()
  const choices = all.filter((c) => glob(listCluster, c.metadata.name) && c.status?.phase !== "Unreachable")
  const [picked, setPicked] = useState<string>()
  const cluster = fanOut ? (picked ?? choices[0]?.metadata.name ?? "") : listCluster
  const [text, setText] = useState(() => skeleton(type, namespace))
  const create = useCreateResources()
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
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), o && (setText(skeleton(type, namespace)), create.reset()))}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={disabled} title="Create from YAML">
          <FilePlus2 /> Create from YAML
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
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
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={!!parseError || !objects.length || !cluster || create.isPending}
            onClick={() =>
              create.mutate(
                { cluster, objects },
                {
                  onSuccess: (created) => {
                    setOpen(false)
                    toast.success(`Created ${created.length} object${created.length > 1 ? "s" : ""} in ${cluster}`)
                    const first = created[0]
                    if (created.length === 1 && first.kind === type.kind) navigate(paths.object({ cluster, group: type.group, version: type.version, resource: type.resource, namespace: first.metadata.namespace, name: first.metadata.name }))
                  },
                },
              )
            }
          >
            {create.isPending ? "Creating…" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
