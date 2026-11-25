import type { MetricsCandidate, RouteRef, ServiceRef } from "@/api/types"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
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
  sources,
  onSourceChange,
  disabled,
}: {
  candidates: MetricsCandidate[]
  /** The default's key; "" is none. */
  value: string
  onChange: (key: string) => void
  /**
   * The keys of the other candidates kept as named sources
   * (more entries of `spec.metrics`). With `onSourceChange`, every candidate but the
   * default offers "Add as a source", ticked while it is one; nothing is
   * offered while there is no default.
   */
  sources?: ReadonlySet<string>
  onSourceChange?: (key: string, on: boolean) => void
  disabled?: boolean
}) {
  return (
    <RadioGroup value={value} onValueChange={onChange} disabled={disabled} className="gap-2">
      {candidates.map((c) => {
        const key = candidateKey(c)
        const unrecordable = !!c.route && !c.route.host
        const footer =
          onSourceChange && value !== "" && value !== key && !unrecordable ? (
            <SourceToggle id={key} on={!!sources?.has(key)} onChange={(on) => onSourceChange(key, on)} disabled={disabled} />
          ) : undefined
        return (
          <Option key={key} value={key} selected={value === key} disabled={unrecordable} footer={footer}>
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

/** "Add as a source" under a candidate that isn't the default: ticked while it is one. */
function SourceToggle({ id, on, onChange, disabled }: { id: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const boxId = `metrics-source-${id}`
  return (
    <div className="border-t px-3 py-2 pl-10">
      <Label htmlFor={boxId} className="flex w-fit cursor-pointer items-center gap-2 text-xs font-normal">
        <Checkbox id={boxId} checked={on} onCheckedChange={(v) => onChange(v === true)} disabled={disabled} />
        Add as a source
      </Label>
    </div>
  )
}

function Option({ value, selected, disabled, footer, children }: { value: string; selected: boolean; disabled?: boolean; footer?: React.ReactNode; children: React.ReactNode }) {
  const id = `metrics-${value || "none"}`
  return (
    <div className={cn("rounded-md border transition-colors", selected && "border-primary bg-primary/5", disabled && "opacity-70")}>
      <Label
        htmlFor={id}
        className={cn("flex cursor-pointer items-start gap-3 rounded-md p-3 font-normal hover:bg-muted/50", disabled && "cursor-not-allowed hover:bg-transparent")}
      >
        <RadioGroupItem id={id} value={value} disabled={disabled} className="mt-0.5" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
      </Label>
      {footer}
    </div>
  )
}
