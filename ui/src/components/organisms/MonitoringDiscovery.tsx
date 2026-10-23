import { Activity, Loader2, RefreshCw } from "lucide-react"
import { useEffect } from "react"
import { useMetricsDiscovery } from "@/api/hooks"
import type { ClusterMetrics } from "@/api/idp"
import type { MetricsCandidate } from "@/api/types"
import { candidateKey, MetricsCandidatePicker } from "@/components/molecules/MetricsCandidatePicker"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

/** What a `Cluster`'s `spec.metrics` records of a candidate: its Service, or its Route with the host and CA found. */
export const metricsOf = (c: MetricsCandidate): ClusterMetrics => (c.route ? { kind: c.kind, route: c.route } : { kind: c.kind, service: c.service })

/**
 * Where a cluster's metrics come from. Nothing is looked for until the user
 * asks: discovery lists every Service of the cluster and asks each candidate
 * through the API server, with the user's own credentials. What they pick
 * (`null`: none) is only recorded when the form it sits in saves.
 * `undefined` is not decided yet: the first candidate that answers is picked
 * once discovery returns.
 */
export function MonitoringDiscovery({
  cluster,
  value,
  onChange,
  disabled,
}: {
  cluster: string
  value: ClusterMetrics | null | undefined
  onChange: (m: ClusterMetrics | null) => void
  disabled?: boolean
}) {
  // Asking is the consent: the query never runs on its own, only on a click (`refetch`), and the cache keeps its answer.
  const q = useMetricsDiscovery(cluster)
  const found = q.data

  useEffect(() => {
    if (!found || value !== undefined) return
    const first = found.find((c) => c.reachable)
    onChange(first ? metricsOf(first) : null)
  }, [found, value, onChange])

  if (q.fetchStatus === "idle" && !found && !q.isError) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-md border border-dashed p-4">
        <p className="text-sm text-muted-foreground">
          Find a Prometheus or Thanos Querier on <span className="font-mono">{cluster}</span>: the portal lists its Services and asks each likely one for its version
          through the API server, as you (on OpenShift, its own querier at its Route). Nothing is saved until you register your choice.
        </p>
        <div className="flex gap-2">
          <Button type="button" size="sm" onClick={() => void q.refetch()} disabled={disabled || !cluster}>
            <Activity /> Find Prometheus
          </Button>
          {value !== null && (
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)} disabled={disabled}>
              Skip
            </Button>
          )}
        </div>
        {value === null && <p className="text-xs text-muted-foreground">No monitoring for now. You can set it up later from the cluster's page.</p>}
      </div>
    )
  }
  if (q.isFetching && !found) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Looking for Prometheus on {cluster}…
        </p>
        <Skeleton className="h-16" />
      </div>
    )
  }
  if (q.isError) {
    return (
      <ErrorState
        error={q.error}
        className="rounded-md border py-6"
        action={
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => void q.refetch()} disabled={q.isFetching}>
              <RefreshCw className={q.isFetching ? "animate-spin" : undefined} /> Try again
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
              Skip monitoring
            </Button>
          </div>
        }
      />
    )
  }
  const candidates = found ?? []
  // A choice recorded earlier that discovery didn't find again is still shown, to keep or change.
  const kept: MetricsCandidate[] =
    value && !candidates.some((c) => candidateKey(c) === candidateKey(value))
      ? [{ ...value, service: value.service && { scheme: "http" as const, ...value.service }, reachable: false, message: "discovery didn't find it this time" }]
      : []
  const all = [...kept, ...candidates]
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {candidates.length ? `Found ${candidates.length === 1 ? "one" : candidates.length} on ${cluster}.` : `Found no Prometheus on ${cluster}.`}
        </p>
        <Button type="button" size="sm" variant="ghost" onClick={() => void q.refetch()} disabled={q.isFetching || disabled}>
          <RefreshCw className={q.isFetching ? "animate-spin" : undefined} /> Look again
        </Button>
      </div>
      <MetricsCandidatePicker
        candidates={all}
        value={value ? candidateKey(value) : ""}
        onChange={(key) => {
          const c = all.find((x) => candidateKey(x) === key)
          onChange(c ? metricsOf(c) : null)
        }}
        disabled={disabled}
      />
    </div>
  )
}
