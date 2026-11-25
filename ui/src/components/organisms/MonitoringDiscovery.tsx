import { Activity, Loader2, RefreshCw } from "lucide-react"
import { useEffect, useRef } from "react"
import { useMetricsDiscovery } from "@/api/hooks"
import type { ClusterMetrics, ClusterMetricsSource } from "@/api/idp"
import type { MetricsCandidate } from "@/api/types"
import { candidateKey, MetricsCandidatePicker } from "@/components/molecules/MetricsCandidatePicker"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { metricsSourcesProblem, sourceNameFor } from "@/lib/metricsSource"

/** What a `Cluster`'s `spec.metrics` records of a candidate: its Service, or its Route with the host and CA found. */
export const metricsOf = (c: MetricsCandidate): ClusterMetrics => (c.route ? { kind: c.kind, route: c.route } : { kind: c.kind, service: c.service })

/** A candidate as one of `spec.metrics.sources`, under `name`. */
const sourceOf = (c: MetricsCandidate, name: string): ClusterMetricsSource => ({ name, ...metricsOf(c) })

/** Whether a candidate can be recorded: a Route whose host the user couldn't read can't. */
const recordable = (c: MetricsCandidate) => !c.route || !!c.route.host

/** A recorded default or source that discovery didn't find again, to show, keep or change. */
const keptCandidate = (m: Pick<ClusterMetrics, "kind" | "service" | "route">): MetricsCandidate => ({
  kind: m.kind,
  route: m.route,
  service: m.service && { scheme: "http" as const, ...m.service },
  reachable: false,
  message: "discovery didn't find it this time",
})

/**
 * Where a cluster's metrics come from. Nothing is looked for until the user
 * asks: discovery lists every Service of the cluster and asks each candidate
 * through the API server, with the user's own credentials. What they pick
 * (`null`: none) is only recorded when the form it sits in saves.
 * `undefined` is not decided yet: the first candidate that answers is picked
 * once discovery returns.
 *
 * Every other Prometheus discovery finds that answers is offered as a named
 * source (`spec.metrics.sources`), ticked: each answer adds those not kept
 * yet, named after their Service (`sourceNameFor`), and the user unticks what
 * they don't want. One that doesn't answer is offered unticked.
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

  // Once per answer (a "Look again" too): the default if none is decided, and every other one that answered as a source, ticked.
  const settled = useRef(0)
  useEffect(() => {
    if (!found || settled.current === q.dataUpdatedAt || value === null) return
    settled.current = q.dataUpdatedAt
    let base: ClusterMetrics | null = value ?? null
    if (value === undefined) {
      const first = found.find((c) => c.reachable && recordable(c))
      base = first ? metricsOf(first) : null
    }
    if (!base) return onChange(null)
    const known = new Set([candidateKey(base), ...(base.sources ?? []).map(candidateKey)])
    const names = (base.sources ?? []).map((s) => s.name)
    const added: ClusterMetricsSource[] = []
    for (const c of found) {
      if (!c.reachable || !recordable(c) || known.has(candidateKey(c))) continue
      const name = sourceNameFor(c, names)
      names.push(name)
      added.push(sourceOf(c, name))
    }
    if (value === undefined || added.length) onChange(withSources(base, [...(base.sources ?? []), ...added]))
  }, [found, q.dataUpdatedAt, value, onChange])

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
  // Choices recorded earlier that discovery didn't find again are still shown, to keep or change.
  const foundKeys = new Set(candidates.map(candidateKey))
  const kept: MetricsCandidate[] = value ? [value, ...(value.sources ?? [])].filter((m) => !foundKeys.has(candidateKey(m))).map(keptCandidate) : []
  const all = [...kept, ...candidates]
  const sources = new Map((value?.sources ?? []).map((s) => [candidateKey(s), s.name]))
  const problem = metricsSourcesProblem(value)
  const setSource = (key: string, name: string | null) => {
    if (!value) return
    const list = value.sources ?? []
    const c = all.find((x) => candidateKey(x) === key)
    if (name === null) return onChange(withSources(value, list.filter((s) => candidateKey(s) !== key)))
    if (sources.has(key)) return onChange(withSources(value, list.map((s) => (candidateKey(s) === key ? { ...s, name } : s))))
    // Ticked: named after its Service, unique among the rest.
    if (c) onChange(withSources(value, [...list, sourceOf(c, sourceNameFor(c, list.map((s) => s.name)))]))
  }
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
          // The new default is no source of its own; the rest stay as they were.
          onChange(c ? withSources(metricsOf(c), (value?.sources ?? []).filter((s) => candidateKey(s) !== key)) : null)
        }}
        sources={sources}
        onSourceChange={setSource}
        disabled={disabled}
      />
      {value && (
        <p className={problem ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {problem ??
            "Widgets ask a source by its name (source: crunchy); one a cluster doesn't name is asked of its default. Untick what you don't want kept."}
        </p>
      )}
    </div>
  )
}

/** `m` with these sources, and no `sources` key at all when there are none. */
function withSources(m: ClusterMetrics, sources: ClusterMetricsSource[]): ClusterMetrics {
  const { sources: _, ...rest } = m
  return sources.length ? { ...rest, sources } : rest
}
