import { PageFilterChips, type PageFilter } from "@/components/molecules/ColumnFilters"

/** The stat/chart filters currently narrowing a widget, each removable: for a widget with no toolbar of its own to show them in. */
export function FilterChips({ active, onClear }: { active: PageFilter[]; onClear: (id: string) => void }) {
  if (!active.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1">
      <PageFilterChips filters={active} onClear={onClear} />
    </div>
  )
}
