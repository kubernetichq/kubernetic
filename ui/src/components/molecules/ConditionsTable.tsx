import type { Intent } from "@/api/idp"
import { Age } from "@/components/atoms/Age"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { DataTable } from "./DataTable"

export interface Condition {
  type: string
  status: string
  reason?: string
  message?: string
  lastTransitionTime?: string
}

/** What something is doing, not whether it is well (Cluster API's): False is that it isn't now. */
const DOING = new Set(["RollingOut", "ScalingUp", "ScalingDown", "Remediating", "Updating", "Deleting", "BundleUnpacking", "InstallPlanPending"])

/**
 * How a condition's status reads, where True isn't good news: a node under
 * pressure, an Argo CD error, KEDA running on a fallback or paused, what
 * Strimzi says isn't ready, or something under way. A KEDA trigger with no
 * work now is no fault either, nor is a Karpenter node that can't be consolidated.
 * `all` are the object's: one that says whether it is Degraded, as OpenShift's
 * operators do, says by Progressing that it is changing, where a Deployment says it came through.
 */
function intentsOf(c: Condition, all: Condition[]): Record<string, Intent> | undefined {
  if (c.type.endsWith("Pressure") || c.type === "NotReady" || c.type === "ComparisonError" || c.type === "ErrorOccurred") return { True: "critical", False: "good" }
  if (c.type === "Fallback" || c.type === "Paused" || c.type === "ReconciliationPaused" || c.type === "Warning" || c.type === "Unmanaged") return { True: "warning", False: "neutral" }
  if (DOING.has(c.type)) return { True: "warning", False: "neutral" }
  if (c.type === "Drifted") return { True: "warning", False: "neutral" }
  // A Job's Failed, and what Operator Lifecycle Manager couldn't do of a Subscription.
  if (c.type.endsWith("Failed") || c.type === "CatalogSourcesUnhealthy" || c.type === "MultipleOperatorGroup") return { True: "critical", False: "good" }
  if (c.type.endsWith("Degraded") || c.type === "Failing") return { True: "critical", False: "good" }
  if (c.type === "Progressing" && all.some((x) => x.type === "Degraded" || x.type === "Failing")) return { True: "warning", False: "neutral" }
  if (c.type === "Updated" || c.type === "Upgradeable") return { False: "warning" }
  if (c.type === "Consolidatable") return { True: "neutral", False: "neutral" }
  if (c.reason === "ScalerNotActive") return { False: "neutral" }
}

/** `status.conditions`, as found on nearly every Kubernetes object. */
export function ConditionsTable({ conditions }: { conditions: Condition[] | undefined }) {
  return (
    <DataTable
      rows={conditions ?? []}
      // Strimzi writes a Warning for each thing it warns of.
      getRowId={(c) => (c.type === "Warning" ? `${c.type}/${c.reason}/${c.message}` : c.type)}
      pageSize={20}
      searchText={(c) => [c.type, c.status, c.reason, c.message].filter(Boolean).join(" ")}
      empty={<p className="py-6 text-center text-sm text-muted-foreground">This object reports no conditions.</p>}
      columns={[
        { id: "type", header: "Type", sortValue: (c) => c.type, cell: (c) => <span className="font-medium">{c.type}</span> },
        { id: "status", header: "Status", sortValue: (c) => c.status, cell: (c) => <StatusBadge value={c.status} intents={intentsOf(c, conditions ?? [])} /> },
        { id: "reason", header: "Reason", sortValue: (c) => c.reason, cell: (c) => c.reason ?? "-" },
        { id: "message", header: "Message", grow: true, sortValue: (c) => c.message, cell: (c) => <TruncatedText beneath text={c.message ?? "-"} className="max-w-full text-muted-foreground" /> },
        { id: "since", header: "Since", sortValue: (c) => c.lastTransitionTime, cell: (c) => <Age timestamp={c.lastTransitionTime} /> },
      ]}
    />
  )
}
