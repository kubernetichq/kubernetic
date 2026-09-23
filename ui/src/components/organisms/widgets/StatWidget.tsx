import { useResourceList } from "@/api/hooks"
import type { StatWidget as StatWidgetSpec } from "@/api/idp"
import { StatCard } from "@/components/molecules/StatCard"
import { matchesWhere } from "@/lib/where"
import { useBound, useBoundQuery, usePageState } from "./pageState"

/**
 * Counts objects. When `selectable` and it has a `where`, clicking it
 * publishes that `where` as a filter for tables listing it in `filterBy`.
 */
export function StatWidget({ widget }: { widget: StatWidgetSpec }) {
  const { value: query, missing } = useBoundQuery(widget.query)
  const { value: where } = useBound(widget.where)
  const { widgets, setWidget } = usePageState()
  const list = useResourceList(missing.length ? null : query)
  const base = (list.data?.items ?? []).filter((o) => matchesWhere(o, query.where))
  const count = base.filter((o) => matchesWhere(o, where)).length
  const partial = list.data?.errors.length ? `${list.data.errors.length} cluster${list.data.errors.length > 1 ? "s" : ""} unreachable` : undefined
  const label = widget.title ?? widget.id
  const clickable = !!widget.selectable && !!where?.length
  const selected = clickable && !!widgets[widget.id]?.filter
  return (
    <StatCard
      label={label}
      icon={widget.icon}
      value={count}
      total={widget.showTotal ? base.length : undefined}
      meter={widget.meter}
      intent={count > 0 && widget.intentWhenNonZero ? widget.intentWhenNonZero : "neutral"}
      loading={list.isPending && !missing.length}
      error={list.isError ? ((list.error as { status?: number }).status === 403 ? "No access" : "Failed to load") : missing.length ? "Waiting for input" : undefined}
      hint={partial}
      selected={selected}
      onClick={clickable ? () => setWidget(widget.id, selected ? { value: undefined, filter: undefined } : { value: true, filter: { label, where: where! } }) : undefined}
    />
  )
}
