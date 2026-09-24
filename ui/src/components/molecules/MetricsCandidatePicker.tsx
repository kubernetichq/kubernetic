import type { MetricsCandidate, ServiceRef } from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { cn } from "@/lib/utils"

/** How a Service port is written everywhere: `namespace/name:port`. */
export const serviceLabel = (s: ServiceRef) => `${s.namespace}/${s.name}:${s.port}`

/** The picker's value for a candidate; "" is none. */
export const candidateKey = (c: MetricsCandidate) => serviceLabel(c.service)

const KIND_LABEL: Record<MetricsCandidate["kind"], string> = { prometheus: "Prometheus", thanos: "Thanos Querier" }

/**
 * Picks where a cluster's metrics come from, among the Services discovery
 * found, or none. A candidate the user can't reach is still offered: others
 * may, and the message says why they can't.
 */
export function MetricsCandidatePicker({
  candidates,
  value,
  onChange,
  disabled,
}: {
  candidates: MetricsCandidate[]
  value: string
  onChange: (key: string) => void
  disabled?: boolean
}) {
  return (
    <RadioGroup value={value} onValueChange={onChange} disabled={disabled} className="gap-2">
      {candidates.map((c) => {
        const key = candidateKey(c)
        return (
          <Option key={key} value={key} selected={value === key}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="truncate font-mono text-sm">{serviceLabel(c.service)}</span>
              <Badge variant="secondary">{KIND_LABEL[c.kind]}</Badge>
              {c.version && <Badge variant="outline">v{c.version}</Badge>}
              {c.service.scheme === "https" && <Badge variant="outline">https</Badge>}
            </div>
            <p className={cn("text-xs", c.reachable ? "text-muted-foreground" : "text-amber-600 dark:text-amber-500")}>
              {c.reachable ? "Answered the Prometheus API through the API server, as you." : `Not reachable: ${c.message ?? "no answer"}.`}
            </p>
          </Option>
        )
      })}
      <Option value="" selected={value === ""}>
        <span className="text-sm">No monitoring for now</span>
        <p className="text-xs text-muted-foreground">You can set it up later from the cluster's page.</p>
      </Option>
    </RadioGroup>
  )
}

function Option({ value, selected, children }: { value: string; selected: boolean; children: React.ReactNode }) {
  const id = `metrics-${value || "none"}`
  return (
    <Label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal transition-colors hover:bg-muted/50",
        selected && "border-primary bg-primary/5",
      )}
    >
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
    </Label>
  )
}
