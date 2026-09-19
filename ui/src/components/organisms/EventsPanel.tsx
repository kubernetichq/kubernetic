import type { K8sObject, ObjectRef } from "@/api/types"
import { ResourceTable } from "./ResourceTable"

/** Events whose involvedObject is this object. */
export function EventsPanel({ objRef, obj }: { objRef: ObjectRef; obj: K8sObject }) {
  return (
    <ResourceTable
      query={{ cluster: objRef.cluster, group: "", version: "v1", resource: "events", namespace: obj.metadata.namespace ?? "default" }}
      where={[
        { path: "involvedObject.kind", op: "eq", value: obj.kind },
        { path: "involvedObject.name", op: "eq", value: obj.metadata.name },
      ]}
      columns={[
        { header: "Last seen", path: "lastTimestamp", format: "age" },
        { header: "Type", path: "type", format: "status", intents: { Warning: "warning", Normal: "neutral" } },
        { header: "Reason", path: "reason" },
        { header: "Message", path: "message" },
        { header: "Count", path: "count", align: "right" },
        { header: "Source", path: "source.component", format: "mono" },
      ]}
      allowDelete={false}
      search={false}
      pageSize={15}
      emptyText="No recent events"
    />
  )
}
