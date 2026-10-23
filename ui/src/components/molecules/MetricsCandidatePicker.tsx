import type { MetricsCandidate, RouteRef, ServiceRef } from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { cn } from "@/lib/utils"

/**
 * How where metrics come from is written everywhere: a Service's port as
 * `namespace/name:port`, a Route as `namespace/name`.
 */
export const metricsLabel = (m: { service?: ServiceRef; route?: RouteRef }) =>
  m.route ? `${m.route.namespace}/${m.route.name}` : m.service ? `${m.service.namespace}/${m.service.name}:${m.service.port}` : ""

/** The picker's value for a candidate; "" is none. A Route's can't be a Service's. */
export const candidateKey = (m: { service?: ServiceRef; route?: RouteRef }) => (m.route ? "route:" : "") + metricsLabel(m)

const KIND_LABEL: Record<MetricsCandidate["kind"], string> = { prometheus: "Prometheus", thanos: "Thanos Querier" }

/**
 * Picks where a cluster's metrics come from, among the Services discovery
 * found (or OpenShift's Route to its querier), or none. A candidate the user
 * can't reach is still offered: others may, and the message says why they
 * can't. A Route whose host they couldn't read isn't: there is nothing to record.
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
          <Option key={key} value={key} selected={value === key} disabled={!!c.route && !c.route.host}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="truncate font-mono text-sm">{metricsLabel(c)}</span>
              <Badge variant="secondary">{KIND_LABEL[c.kind]}</Badge>
              {c.route && <Badge variant="outline">OpenShift Route</Badge>}
              {c.version && <Badge variant="outline">v{c.version}</Badge>}
              {c.service?.scheme === "https" && <Badge variant="outline">https</Badge>}
            </div>
            {c.route?.host && <p className="truncate font-mono text-xs text-muted-foreground">https://{c.route.host}</p>}
            <p className={cn("text-xs", c.reachable ? "text-muted-foreground" : "text-amber-600 dark:text-amber-500")}>
              {c.reachable ? (c.route ? "Answered the Prometheus API at its Route, as you." : "Answered the Prometheus API through the API server, as you.") : `Not reachable: ${c.message ?? "no answer"}.`}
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

function Option({ value, selected, disabled, children }: { value: string; selected: boolean; disabled?: boolean; children: React.ReactNode }) {
  const id = `metrics-${value || "none"}`
  return (
    <Label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal transition-colors hover:bg-muted/50",
        selected && "border-primary bg-primary/5",
        disabled && "cursor-not-allowed opacity-70 hover:bg-transparent",
      )}
    >
      <RadioGroupItem id={id} value={value} disabled={disabled} className="mt-0.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
    </Label>
  )
}
