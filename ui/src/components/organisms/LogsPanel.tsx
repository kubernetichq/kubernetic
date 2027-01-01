import { useState } from "react"
import { useSearchParams } from "react-router"
import { useLogs, usePodsLogs } from "@/api/hooks"
import { MAX_LOG_LINES } from "@/api/watch"
import type { K8sObject, ObjectRef } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { LogViewer, type LogLine } from "@/components/molecules/LogViewer"
import { SelectField } from "@/components/molecules/SelectField"
import { containersOf, hasFailed, initContainersOf, podRef, startContainer, waitingOf, type PodSets } from "./usePodSets"

/**
 * Logs of one container of a pod, followed while open, filling the screen below.
 * It opens on the one the URL names (`?container=`, as the Containers card links to), if the pod has it.
 */
export function LogsPanel({ objRef, pod }: { objRef: ObjectRef; pod: K8sObject }) {
  const own = containersOf(pod)
  const containers = [...own, ...initContainersOf(pod)]
  const linked = useSearchParams()[0].get("container")
  const [container, setContainer] = useState(() => (linked && containers.includes(linked) ? linked : (startContainer([pod]) ?? containers[0])))
  const logs = useLogs(objRef, container)
  const waiting = waitingOf(pod, container)
  if (logs.isError) return <ErrorState error={logs.error} />
  return (
    <LogViewer
      fill
      title={`${pod.metadata.name} › ${container}`}
      source={container}
      toolbar={<SelectField label="Container" value={container} options={containers.map((c) => ({ value: c, label: own.includes(c) ? c : `${c} (init)` }))} onChange={setContainer} className="w-64" />}
      lines={logs.data}
      loading={logs.isPending}
      emptyText={waiting ? `Container is ${waiting.reason}: no logs yet.` : "No logs yet."}
    />
  )
}

/** Merged, each pod's logs are read as that user: a bound on the fan-out. */
export const MAX_PODS = 10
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

/**
 * Logs of the pods a workload, Service or custom resource runs, merged. Pods of
 * different workloads are never mixed: with several, one is picked at a time.
 */
export function PodSetLogsPanel({ sets, kind }: { sets: PodSets; kind: string }) {
  const [groupKey, setGroupKey] = useState<string>()
  const [podName, setPodName] = useState(ALL)
  const [picked, setContainer] = useState<string>()
  const group = sets.groups.find((g) => g.key === groupKey) ?? sets.groups.find((g) => hasFailed(g.pods)) ?? sets.groups[0]
  const pods = group?.pods ?? []
  const pod = pods.find((p) => p.metadata.name === podName)
  const containers = [...new Set(pods.flatMap(containersOf))]
  const container = picked && containers.includes(picked) ? picked : startContainer(pod ? [pod] : pods)
  const targets = pod ? [pod] : pods.slice(0, MAX_PODS)
  const logs = usePodsLogs(targets.map(podRef), container)

  if (sets.error) return <ErrorState error={sets.error} />
  if (!sets.loading && !group) return <EmptyState icon="scroll-text" title="No pods" description={`Nothing is running for this ${kind} right now.`} />

  const failed = logs.find((l) => l.isError)
  const loading = sets.loading || (logs.length > 0 && logs.every((l) => l.isPending))
  const lines =
    targets.length === 1
      ? logs[0]?.data
      : // As many lines as one log keeps: the newest of all of them.
        mergeLogs(targets.map((p, i) => ({ source: p.metadata.name, lines: logs[i]?.data ?? [] }))).slice(-MAX_LOG_LINES)
  const waiting = targets.map((p) => waitingOf(p, container)).find(Boolean)
  if (failed && logs.every((l) => l.isError || !l.data)) return <ErrorState error={failed.error} />
  return (
    <LogViewer
      fill
      title={`${pod ? pod.metadata.name : `${group?.kind} ${group?.name}`} › ${container}`}
      source={`${group?.key}/${pod ? podName : ALL}/${container}`}
      lines={lines}
      loading={loading}
      emptyText={waiting ? `Container is ${waiting.reason}: no logs yet.` : "No logs yet."}
      toolbar={
        <>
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
          {pods.length > targets.length && (
            <span className="pb-2 text-xs text-muted-foreground">
              The first {targets.length} of {pods.length} pods; pick one for the rest
            </span>
          )}
        </>
      }
    />
  )
}
