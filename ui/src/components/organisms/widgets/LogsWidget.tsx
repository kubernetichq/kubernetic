import { useMemo } from "react"
import { usePodsLogs, useResourceList } from "@/api/hooks"
import type { LogsWidget as LogsWidgetSpec } from "@/api/idp"
import { MAX_LOG_LINES } from "@/api/watch"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { LogViewer } from "@/components/molecules/LogViewer"
import { matchingLogLines } from "@/lib/logFields"
import { matchesWhere } from "@/lib/where"
import { MAX_PODS, mergeLogs } from "../LogsPanel"
import { containersOf, podRef, waitingOf } from "../usePodSets"
import { useBound, useBoundQuery } from "./pageState"
import { WaitingForInput, WidgetFrame } from "./WidgetFrame"

/**
 * The logs of the pods a query lists, merged by time and followed, or the
 * lines of them about one thing: see `LogsWidget` in `api/idp.ts`. With no
 * title it stands on the page by itself, as an object's Logs tab does.
 */
export function LogsWidget({ widget }: { widget: LogsWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const { value: where, missing: missingWhere } = useBound(widget.lines)
  const waitingFor = [...missing, ...missingWhere]
  const pods = useResourceList(waitingFor.length ? null : query)
  const matching = useMemo(() => (pods.data?.items ?? []).filter((p) => matchesWhere(p, query.where)), [pods.data, query.where])
  const targets = matching.slice(0, MAX_PODS)
  // The first pod's stands for them all: the replicas of one controller.
  const container = widget.container ?? (targets[0] ? containersOf(targets[0])[0] : undefined)
  const logs = usePodsLogs(targets.map(podRef), container)
  const lines = useMemo(() => {
    const streams = targets.map((p, i) => ({ source: p.metadata.name, lines: matchingLogLines(logs[i]?.data ?? [], where) }))
    return streams.length === 1 ? streams[0].lines : mergeLogs(streams).slice(-MAX_LOG_LINES)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets.map((p) => p.metadata.uid).join(), logs.map((l) => l.dataUpdatedAt).join(), where])

  const failed = logs.find((l) => l.isError)
  const waiting = targets.map((p) => waitingOf(p, container)).find(Boolean)
  const body = waitingFor.length ? (
    <WaitingForInput missing={waitingFor} />
  ) : pods.isError ? (
    <ErrorState error={pods.error} />
  ) : pods.data && !targets.length ? (
    <EmptyState icon="scroll-text" title="No pods" description={`Nothing matching ${query.labelSelector ?? "the query"} runs${query.namespace ? ` in ${query.namespace}` : ""}.`} />
  ) : failed && logs.every((l) => l.isError || !l.data) ? (
    <ErrorState error={failed.error} />
  ) : (
    <LogViewer
      fill={widget.fill}
      title={widget.title ?? targets.map((p) => p.metadata.name).join(", ")}
      source={targets.map((p) => p.metadata.uid).join()}
      lines={lines}
      loading={pods.isPending || (logs.length > 0 && logs.every((l) => l.isPending))}
      emptyText={
        waiting
          ? `Container is ${waiting.reason}: no logs yet.`
          : (widget.emptyText ?? (where?.length ? `None of the last ${MAX_LOG_LINES.toLocaleString("en-US")} lines ${targets.length === 1 ? `of ${targets[0].metadata.name}` : "of each pod"} match.` : "No logs yet."))
      }
      toolbar={
        matching.length > targets.length ? (
          <span className="pb-2 text-xs text-muted-foreground">
            The first {targets.length} of {matching.length} pods
          </span>
        ) : undefined
      }
    />
  )
  if (!widget.title) return body
  return (
    <WidgetFrame title={widget.title} description={widget.description}>
      {body}
    </WidgetFrame>
  )
}
