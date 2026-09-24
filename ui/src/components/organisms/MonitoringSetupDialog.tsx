import { Activity, Loader2 } from "lucide-react"
import { useState } from "react"
import { useCan, usePatchResource } from "@/api/hooks"
import { HUB_CLUSTER, IDP_GROUP, type Cluster, type ClusterMetrics } from "@/api/idp"
import { IDP_TYPES } from "@/api/idpHooks"
import type { ClusterObject } from "@/api/types"
import { ErrorState } from "@/components/molecules/ErrorState"
import { serviceLabel } from "@/components/molecules/MetricsCandidatePicker"
import { PermissionGate } from "@/components/molecules/PermissionGate"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { MonitoringDiscovery } from "./MonitoringDiscovery"

/**
 * "Monitoring" on a registered cluster's page: where its metrics come from
 * (its `spec.metrics`), changed by finding the cluster's Prometheus again, as
 * the user, and saving their pick. Also how a cluster registered by its
 * server (oidc mode) gets its monitoring, since the IDP only reaches such a
 * cluster once it is registered.
 */
export function MonitoringSetupDialog({ cluster }: { cluster: ClusterObject<Cluster> }) {
  const [open, setOpen] = useState(false)
  const current = cluster.spec.metrics
  const [value, setValue] = useState<ClusterMetrics | null | undefined>(current)
  const patch = usePatchResource()
  const allowed = useCan("patch", { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "clusters", namespaced: false })
  const name = cluster.metadata.name
  const changed = JSON.stringify(value ?? null) !== JSON.stringify(current ?? null)

  const openWith = (next: boolean) => {
    setOpen(next)
    if (next) {
      setValue(current)
      patch.reset()
    }
  }
  const save = () =>
    patch.mutate(
      // A merge patch: null removes it.
      { ref: { ...IDP_TYPES.clusters, name }, patch: { spec: { metrics: value ?? null } } },
      { onSuccess: () => setOpen(false) },
    )

  return (
    <>
      <PermissionGate allowed={allowed}>
        <Button size="sm" variant="outline" onClick={() => openWith(true)} disabled={!allowed}>
          <Activity /> {current ? <span className="font-mono text-xs">{serviceLabel(current.service)}</span> : "Set up monitoring"}
        </Button>
      </PermissionGate>
      <Dialog open={open} onOpenChange={openWith}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Monitoring for {name}</DialogTitle>
            <DialogDescription>
              {current ? (
                <>
                  Metrics come from <span className="font-mono">{serviceLabel(current.service)}</span>, through the API server, as each user.
                </>
              ) : (
                "Where this cluster's metrics come from: a Prometheus or Thanos Querier, queried through the API server as each user."
              )}
            </DialogDescription>
          </DialogHeader>
          <MonitoringDiscovery cluster={name} value={value} onChange={setValue} disabled={patch.isPending} />
          {patch.isError && <ErrorState error={patch.error} className="rounded-md border py-6" />}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={!changed || value === undefined || patch.isPending}>
              {patch.isPending && <Loader2 className="animate-spin" />} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
