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
      searchText={(c) => [c.type, c.status, c.reason, c.message].filter(Boolean).join(" ")}
      empty={<p className="py-6 text-center text-sm text-muted-foreground">This object reports no conditions.</p>}
      columns={[
        { id: "type", header: "Type", sortValue: (c) => c.type, cell: (c) => <span className="font-medium">{c.type}</span> },
        { id: "status", header: "Status", sortValue: (c) => c.status, cell: (c) => <StatusBadge value={c.status} intents={c.type.endsWith("Pressure") || c.type === "ComparisonError" ? { True: "critical", False: "good" } : undefined} /> },
        { id: "reason", header: "Reason", sortValue: (c) => c.reason, cell: (c) => c.reason ?? "—" },
        { id: "message", header: "Message", sortValue: (c) => c.message, cell: (c) => <span className="text-muted-foreground">{c.message ?? "—"}</span> },
        { id: "since", header: "Since", sortValue: (c) => c.lastTransitionTime, cell: (c) => <Age timestamp={c.lastTransitionTime} /> },
      ]}
    />
  )
}
