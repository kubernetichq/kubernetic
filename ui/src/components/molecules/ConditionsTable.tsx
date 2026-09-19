import { Age } from "@/components/atoms/Age"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { DataTable } from "./DataTable"

export interface Condition {
  type: string
  status: string
  reason?: string
  message?: string
  lastTransitionTime?: string
}

/** `status.conditions`, as found on nearly every Kubernetes object. */
export function ConditionsTable({ conditions }: { conditions: Condition[] | undefined }) {
  return (
    <DataTable
      rows={conditions ?? []}
      getRowId={(c) => c.type}
      pageSize={20}
      empty={<p className="py-6 text-center text-sm text-muted-foreground">This object reports no conditions.</p>}
      columns={[
        { id: "type", header: "Type", cell: (c) => <span className="font-medium">{c.type}</span> },
        { id: "status", header: "Status", cell: (c) => <StatusBadge value={c.status} intents={c.type.endsWith("Pressure") || c.type === "ComparisonError" ? { True: "critical", False: "good" } : undefined} /> },
        { id: "reason", header: "Reason", cell: (c) => c.reason ?? "—" },
        { id: "message", header: "Message", cell: (c) => <span className="text-muted-foreground">{c.message ?? "—"}</span> },
        { id: "since", header: "Since", cell: (c) => <Age timestamp={c.lastTransitionTime} /> },
      ]}
    />
  )
}
