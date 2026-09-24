import { useResourceList } from "@/api/hooks"
import type { CapacityWidget as CapacityWidgetSpec, QuantitySum } from "@/api/idp"
import { CapacityCard, type CapacityLimits } from "@/components/molecules/CapacityCard"
import { sumAndCount } from "@/lib/quantity"
import { matchesWhere } from "@/lib/where"
import { useBound, useBoundQuery } from "./pageState"

const statusText = (status: number | undefined, what: string) =>
  status === 403 ? `No access to ${what}` : status === 404 ? `Not served: ${what === "metrics" ? "no metrics-server" : `no ${what}`}` : "Failed to load"

/**
 * Sums one part of the card over its query. A part the widget doesn't
 * define still calls the hooks (with no query) and returns undefined.
 */
interface Part {
  loading: boolean
  /** Undefined while loading or when it can't be known (`note` says why). */
  sum?: number
  /** Values that weren't quantities, e.g. containers without a limit. */
  unset?: number
  note?: string
  /** Clusters that failed to answer at all. */
  unreachable: number
}

function usePart(part: QuantitySum | undefined, what: string): Part | undefined {
  const bound = useBoundQuery(part?.query)
  const missing = bound.missing.length > 0
  const list = useResourceList(part && !missing ? bound.value! : null)
  if (!part) return undefined
  if (missing) return { loading: false, note: "Waiting for input", unreachable: 0 }
  if (list.isPending) return { loading: true, unreachable: 0 }
  if (list.isError) return { loading: false, note: statusText((list.error as { status?: number }).status, what), unreachable: 0 }
  const errors = list.data.errors
  // A cluster that answers the total but not this part (no metrics-server there) would
  // make it read low: show it as unknown rather than as a partial sum.
  const unserved = errors.filter((e) => e.status === 404 || e.status === 403)
  if (unserved.length) return { loading: false, note: `${statusText(unserved[0].status, what)} on ${unserved.map((e) => e.cluster).join(", ")}`, unreachable: 0 }
  const items = list.data.items.filter((o) => matchesWhere(o, bound.value!.where))
  return { loading: false, ...sumAndCount(items, part.sum), unreachable: errors.length }
}

/** Requested, limits and used of one resource against a total, e.g. the nodes' allocatable memory. */
export function CapacityWidget({ widget }: { widget: CapacityWidgetSpec }) {
  const total = usePart(widget.total, "nodes")!
  const requested = usePart(widget.requested, "pods")
  const limits = usePart(widget.limits, "pods")
  const used = usePart(widget.used, "metrics")
  // The title may name what is summed: `Memory · {{widgets.nodes.selectedRow.metadata.name ?? 'all nodes'}}`.
  const title = useBound(widget.title).value
  const parts = [total, requested, limits, used]
  const unreachable = Math.max(...parts.map((p) => p?.unreachable ?? 0))
  const asPart = (p: Part | undefined) => (p ? { value: p.sum, note: p.note } : undefined)
  return (
    <CapacityCard
      label={title || widget.id}
      icon={widget.icon}
      unit={widget.unit}
      total={total.sum}
      requested={asPart(requested)}
      limits={limits ? ({ ...asPart(limits), unset: limits.unset } satisfies CapacityLimits) : undefined}
      used={asPart(used)}
      meter={widget.meter}
      loading={parts.some((p) => p?.loading)}
      error={total.sum === undefined && !total.loading ? total.note : undefined}
      hint={unreachable ? `${unreachable} cluster${unreachable > 1 ? "s" : ""} unreachable` : undefined}
    />
  )
}
