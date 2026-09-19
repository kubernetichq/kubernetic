import { useResourceList } from "@/api/hooks"
import type { StatWidget as StatWidgetSpec } from "@/api/idp"
import { StatCard } from "@/components/molecules/StatCard"
import { matchesWhere } from "@/lib/where"
import { useBound } from "./pageState"

export function StatWidget({ widget }: { widget: StatWidgetSpec }) {
  const { value: query, missing } = useBound(widget.query)
  const { value: where } = useBound(widget.where)
  const list = useResourceList(missing.length ? null : query)
  const base = (list.data?.items ?? []).filter((o) => matchesWhere(o, query.where))
  const count = base.filter((o) => matchesWhere(o, where)).length
  const partial = list.data?.errors.length ? `${list.data.errors.length} cluster${list.data.errors.length > 1 ? "s" : ""} unreachable` : undefined
  return (
    <StatCard
      label={widget.title ?? widget.id}
      icon={widget.icon}
      value={count}
      total={widget.showTotal ? base.length : undefined}
      intent={count > 0 && widget.intentWhenNonZero ? widget.intentWhenNonZero : "neutral"}
      loading={list.isPending && !missing.length}
      error={list.isError ? ((list.error as { status?: number }).status === 403 ? "No access" : "Failed to load") : missing.length ? "Waiting for input" : undefined}
      hint={partial}
    />
  )
}
