import { useResourceList } from "@/api/hooks"
import type { CapacityWidget as CapacityWidgetSpec, Query } from "@/api/idp"
import { CapacityCard } from "@/components/molecules/CapacityCard"
import { sumQuantities } from "@/lib/quantity"
import { matchesWhere } from "@/lib/where"
import { useBound, useBoundQuery } from "./pageState"

function useSum(query: Query, missing: string[], path: string) {
  const list = useResourceList(missing.length ? null : query)
  const items = (list.data?.items ?? []).filter((o) => matchesWhere(o, query.where))
  const status = (list.error as { status?: number } | null)?.status
  return {
    value: sumQuantities(items, path),
    loading: list.isPending && !missing.length,
    error: list.isError ? (status === 403 ? "No access" : status === 404 ? "Not served by this cluster" : "Failed to load") : undefined,
    unreachable: list.data?.errors.length ?? 0,
  }
}

/** Sums a quantity over two queries, e.g. pods' CPU requests out of the nodes' allocatable CPU. */
export function CapacityWidget({ widget }: { widget: CapacityWidgetSpec }) {
  const total = useBoundQuery(widget.total.query)
  const used = useBoundQuery(widget.used.query)
  const t = useSum(total.value, total.missing, widget.total.sum)
  const u = useSum(used.value, used.missing, widget.used.sum)
  const unreachable = Math.max(t.unreachable, u.unreachable)
  // The title may name what is summed: `CPU requested · {{widgets.nodes.selectedRow.metadata.name ?? 'all nodes'}}`.
  const title = useBound(widget.title).value
  return (
    <CapacityCard
      label={title || widget.id}
      icon={widget.icon}
      unit={widget.unit}
      used={u.value}
      total={t.value}
      usedLabel={widget.usedLabel}
      meter={widget.meter}
      loading={t.loading || u.loading}
      error={t.error ?? u.error ?? (total.missing.length || used.missing.length ? "Waiting for input" : undefined)}
      hint={unreachable ? `${unreachable} cluster${unreachable > 1 ? "s" : ""} unreachable` : undefined}
    />
  )
}
