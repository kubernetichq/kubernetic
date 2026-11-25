import { Activity, Loader2, RefreshCw } from "lucide-react"
import { useEffect, useRef } from "react"
import { useMetricsDiscovery } from "@/api/hooks"
import type { ClusterMetricsSource } from "@/api/idp"
import type { MetricsCandidate } from "@/api/types"
import { candidateKey, MetricsCandidatePicker } from "@/components/molecules/MetricsCandidatePicker"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { defaultSource, metricsSourcesProblem, sourceNameFor } from "@/lib/metricsSource"

/**
 * What a `Cluster`'s `spec.metrics` records of a candidate: named
 * `namespace/name`, its Service, or its Route with the host and CA found;
 * marked `default` when it is.
 */
const sourceOf = (c: MetricsCandidate, isDefault: boolean): ClusterMetricsSource => ({
  name: sourceNameFor(c),
  kind: c.kind,
  ...(isDefault ? { default: true } : {}),
  ...(c.route ? { route: c.route } : { service: c.service }),
})

/** Whether a candidate can be recorded: a Route whose host the user couldn't read can't. */
const recordable = (c: MetricsCandidate) => !c.route || !!c.route.host

/** The list with `chosen` as its default, first; the old default is dropped, the rest kept as they were. */
function withDefault(list: ClusterMetricsSource[], chosen: ClusterMetricsSource): ClusterMetricsSource[] {
  const old = defaultSource(list)
  const key = candidateKey(chosen)
  const rest = list.filter((s) => s !== old && candidateKey(s) !== key).map(({ default: _, ...s }) => s)
  return [{ ...chosen, default: true }, ...rest]
}

/** A recorded entry that discovery didn't find again, to show, keep or change. */
const keptCandidate = (m: ClusterMetricsSource): MetricsCandidate => ({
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
 * The value is `spec.metrics`' list: the radio picks its `default`, and
 * every other Prometheus discovery finds that answers is offered as another
 * entry, ticked: each answer adds those not kept yet, named `namespace/name`
 * (`sourceNameFor`), and the user unticks what they don't want. One that
 * doesn't answer is offered unticked. Another name is written in the
 * Cluster's YAML.
 */
export function MonitoringDiscovery({
  cluster,
  value,
  onChange,
  disabled,
}: {
  cluster: string
  value: ClusterMetricsSource[] | null | undefined
  onChange: (m: ClusterMetricsSource[] | null) => void
  disabled?: boolean
}) {
  // Asking is the consent: the query never runs on its own, only on a click (`refetch`), and the cache keeps its answer.
  const q = useMetricsDiscovery(cluster)
  const found = q.data
  const list = value ?? []
  const current = defaultSource(list)

  // Once per answer (a "Look again" too): the default if none is decided, and every other one that answered, ticked.
  const settled = useRef(0)
  useEffect(() => {
    if (!found || settled.current === q.dataUpdatedAt || value === null) return
    settled.current = q.dataUpdatedAt
    let base = value ?? []
    if (value === undefined) {
      const first = found.find((c) => c.reachable && recordable(c))
      base = first ? [sourceOf(first, true)] : []
    }
    if (!base.length) return onChange(null)
    const known = new Set(base.map(candidateKey))
    const added = found.filter((c) => c.reachable && recordable(c) && !known.has(candidateKey(c))).map((c) => sourceOf(c, false))
    if (value === undefined || added.length) onChange([...base, ...added])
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
  const kept: MetricsCandidate[] = list.filter((m) => !foundKeys.has(candidateKey(m))).map(keptCandidate)
  const all = [...kept, ...candidates]
  const others = new Set(list.filter((s) => s !== current).map(candidateKey))
  // Only names written in the YAML can clash: discovery's are namespace/name.
  const problem = metricsSourcesProblem(value)
  const setSource = (key: string, on: boolean) => {
    if (!current) return
    const c = all.find((x) => candidateKey(x) === key)
    if (!on) return onChange(list.filter((s) => candidateKey(s) !== key))
    if (c && !others.has(key)) onChange([...list, sourceOf(c, false)])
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
        value={current ? candidateKey(current) : ""}
        onChange={(key) => {
          const c = all.find((x) => candidateKey(x) === key)
          if (!c) return onChange(null)
          // An entry already kept keeps its name (one written in the YAML too).
          onChange(withDefault(list, list.find((s) => candidateKey(s) === key) ?? sourceOf(c, true)))
        }}
        sources={others}
        onSourceChange={setSource}
        disabled={disabled}
      />
      {problem && <p className="text-xs text-destructive">{problem}</p>}
    </div>
  )
}
