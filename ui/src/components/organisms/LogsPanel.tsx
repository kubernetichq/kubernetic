import { useState } from "react"
import { useLogs, usePodsLogs } from "@/api/hooks"
import type { ClusterObject, K8sObject, ObjectRef } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { LogViewer, type LogLine } from "@/components/molecules/LogViewer"
import { SelectField } from "@/components/molecules/SelectField"
import type { PodSets } from "./usePodSets"

const containersOf = (pod: K8sObject): string[] => pod.spec?.containers?.map((c: { name: string }) => c.name) ?? []
const waitingOf = (pod: K8sObject, container: string | undefined) => pod.status?.containerStatuses?.find((c: { name: string }) => c.name === container)?.state?.waiting

/** Logs of one container of a pod, refreshed while open. */
export function LogsPanel({ objRef, pod }: { objRef: ObjectRef; pod: K8sObject }) {
  const containers = containersOf(pod)
  const [container, setContainer] = useState(containers[0])
  const logs = useLogs(objRef, container)
  const waiting = waitingOf(pod, container)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-3">
        <SelectField label="Container" value={container} options={containers.map((c) => ({ value: c, label: c }))} onChange={setContainer} className="w-64" />
        <span className="pb-2 text-xs text-muted-foreground">Following — refreshes every 5s</span>
      </div>
      {logs.isError ? (
        <ErrorState error={logs.error} />
      ) : (
        <LogViewer lines={logs.data} loading={logs.isPending} emptyText={waiting ? `Container is ${waiting.reason}: no logs yet.` : "No logs yet."} />
      )}
    </div>
  )
}

/** Merged, each pod's logs are read as that user: a bound on the fan-out. */
const MAX_PODS = 10
const ALL = "*"
const TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/

/**
 * Interleaves several pods' lines by the timestamp each carries. A line without
 * one (a stack trace) stays after the line before it.
 */
export function mergeLogs(streams: { source: string; lines: string[] }[]): LogLine[] {
  const all: { at: number; seq: number; line: LogLine }[] = []
  for (const s of streams) {
    let at = 0
    for (const text of s.lines) {
      const m = TIMESTAMP.exec(text)
      if (m) at = Date.parse(m[0])
      all.push({ at, seq: all.length, line: { text, source: s.source } })
    }
  }
  return all.sort((a, b) => a.at - b.at || a.seq - b.seq).map((x) => x.line)
}

const podRef = (p: ClusterObject): ObjectRef => ({ cluster: p.$cluster, group: "", version: "v1", resource: "pods", namespace: p.metadata.namespace, name: p.metadata.name })

/**
 * Logs of the pods a workload, Service or custom resource runs, merged. Pods of
 * different workloads are never mixed: with several, one is picked at a time.
 */
export function PodSetLogsPanel({ sets, kind }: { sets: PodSets; kind: string }) {
  const [groupKey, setGroupKey] = useState<string>()
  const [podName, setPodName] = useState(ALL)
  const [picked, setContainer] = useState<string>()
  const group = sets.groups.find((g) => g.key === groupKey) ?? sets.groups[0]
  const pods = group?.pods ?? []
  const containers = [...new Set(pods.flatMap(containersOf))]
  const container = picked && containers.includes(picked) ? picked : containers[0]
  const pod = pods.find((p) => p.metadata.name === podName)
  const targets = pod ? [pod] : pods.slice(0, MAX_PODS)
  const logs = usePodsLogs(targets.map(podRef), container)

  if (sets.error) return <ErrorState error={sets.error} />
  if (!sets.loading && !group) return <EmptyState icon="scroll-text" title="No pods" description={`Nothing is running for this ${kind} right now.`} />

  const failed = logs.find((l) => l.isError)
  const loading = sets.loading || (logs.length > 0 && logs.every((l) => l.isPending))
  const lines =
    targets.length === 1
      ? logs[0]?.data
      : mergeLogs(targets.map((p, i) => ({ source: p.metadata.name, lines: logs[i]?.data ?? [] })))
  const waiting = targets.map((p) => waitingOf(p, container)).find(Boolean)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        {sets.groups.length > 1 && (
          <SelectField
            label="Workload"
            value={group?.key}
            options={sets.groups.map((g) => ({ value: g.key, label: `${g.kind} ${g.name} (${g.pods.length})` }))}
            onChange={(k) => (setGroupKey(k), setPodName(ALL))}
            className="w-72"
          />
        )}
        <SelectField label="Pod" value={pod ? podName : ALL} options={[{ value: ALL, label: `All pods (${pods.length})` }, ...pods.map((p) => ({ value: p.metadata.name, label: p.metadata.name }))]} onChange={setPodName} className="w-72" />
        <SelectField label="Container" value={container} options={containers.map((c) => ({ value: c, label: c }))} onChange={setContainer} className="w-56" />
        <span className="pb-2 text-xs text-muted-foreground">
          {pods.length > targets.length ? `Following the first ${targets.length} of ${pods.length} pods; pick one for the rest` : "Following"} — refreshes every 5s
        </span>
      </div>
      {failed && logs.every((l) => l.isError || !l.data) ? (
        <ErrorState error={failed.error} />
      ) : (
        <LogViewer lines={lines} loading={loading} emptyText={waiting ? `Container is ${waiting.reason}: no logs yet.` : "No logs yet."} />
      )}
    </div>
  )
}
