import { Activity, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"
import { useCan, usePatchResource } from "@/api/hooks"
import { HUB_CLUSTER, IDP_GROUP, type Cluster, type ClusterMetricsSource } from "@/api/idp"
import { IDP_TYPES } from "@/api/idpHooks"
import type { ClusterObject } from "@/api/types"
import { ErrorState } from "@/components/molecules/ErrorState"
import { metricsLabel } from "@/components/molecules/MetricsCandidatePicker"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import { defaultSource, metricsSources, metricsSourcesProblem } from "@/lib/metricsSource"
import { MonitoringDiscovery } from "./MonitoringDiscovery"

/**
 * "Monitoring" of a registered cluster, opened from its page's actions: where its metrics come from
 * (its `spec.metrics`), changed by finding the cluster's Prometheus again, as
 * the user, and saving their pick. Also how a cluster registered by its
 * server (oidc mode) gets its monitoring, since the IDP only reaches such a
 * cluster once it is registered.
 */
export function MonitoringSetupDialog({ cluster, open, onOpenChange }: { cluster: ClusterObject<Cluster>; open: boolean; onOpenChange: (open: boolean) => void }) {
  const list = metricsSources(cluster.spec.metrics)
  const initial = list.length ? list : undefined
  const current = defaultSource(list)
  const others = list.filter((s) => s !== current)
  const [value, setValue] = useState<ClusterMetricsSource[] | null | undefined>(initial)
  const patch = usePatchResource()
  const name = cluster.metadata.name
  const changed = JSON.stringify(value ?? null) !== JSON.stringify(initial ?? null)

  // Each opening starts from what the cluster has now; not again as it changes under the dialog.
  useEffect(() => {
    if (!open) return
    setValue(initial)
    patch.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const save = () =>
    patch.mutate(
      // A merge patch: the list replaces what was there (a single object too), null removes it.
      { ref: { ...IDP_TYPES.clusters, name }, patch: { spec: { metrics: value ?? null } } },
      { onSuccess: () => onOpenChange(false) },
    )

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Monitoring for {name}</DialogTitle>
            <DialogDescription>
              {current ? (
                <>
                  Metrics come from <span className="font-mono">{metricsLabel(current)}</span>, {current.route ? <>at its Route (<span className="font-mono">{current.route.host}</span>)</> : "through the API server"}, as each user
                  {others.length ? <>, and from {others.length === 1 ? "one more source" : `${others.length} more sources`} (<span className="font-mono">{others.map((s) => s.name ?? metricsLabel(s)).join(", ")}</span>)</> : null}.
                </>
              ) : (
                "Where this cluster's metrics come from: a Prometheus or Thanos Querier, queried through the API server as each user."
              )}
            </DialogDescription>
          </DialogHeader>
          <MonitoringDiscovery cluster={name} value={value} onChange={setValue} disabled={patch.isPending} />
          {patch.isError && <ErrorState error={patch.error} className="rounded-md border py-6" />}
          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={!changed || value === undefined || !!metricsSourcesProblem(value) || patch.isPending}>
              {patch.isPending && <Loader2 className="animate-spin" />} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** "Monitoring" in a cluster's actions menu, naming where its metrics come from; opens `MonitoringSetupDialog`. */
export function MonitoringMenuItem({ cluster, onSelect }: { cluster: ClusterObject<Cluster>; onSelect: () => void }) {
  const allowed = useCan("patch", { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "clusters", namespaced: false })
  const current = defaultSource(metricsSources(cluster.spec.metrics))
  return (
    <DropdownMenuItem disabled={!allowed} onSelect={onSelect}>
      <Activity /> {current ? "Monitoring" : "Set up monitoring"}
      {current && <DropdownMenuShortcut className="max-w-40 truncate font-mono">{metricsLabel(current)}</DropdownMenuShortcut>}
    </DropdownMenuItem>
  )
}
