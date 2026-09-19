import { useState } from "react"
import { useLogs } from "@/api/hooks"
import type { K8sObject, ObjectRef } from "@/api/types"
import { ErrorState } from "@/components/molecules/ErrorState"
import { LogViewer } from "@/components/molecules/LogViewer"
import { SelectField } from "@/components/molecules/SelectField"

/** Logs of one container of a pod, refreshed while open. */
export function LogsPanel({ objRef, pod }: { objRef: ObjectRef; pod: K8sObject }) {
  const containers: string[] = pod.spec?.containers?.map((c: { name: string }) => c.name) ?? []
  const [container, setContainer] = useState(containers[0])
  const logs = useLogs(objRef, container)
  const waiting = pod.status?.containerStatuses?.find((c: { name: string }) => c.name === container)?.state?.waiting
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
