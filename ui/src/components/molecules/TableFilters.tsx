import type { TableFilter } from "@/api/idp"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

/** The option a filter starts on: its `default`, else its first. */
export function initialOption(filter: TableFilter): string | undefined {
  return filter.options.some((o) => o.label === filter.default) ? filter.default : filter.options[0]?.label
}

/**
 * A table's own filters, beside its search box: each one a choice between
 * options that narrow its rows. `chosen` is the option's label, by filter id.
 */
export function TableFilters({ filters, chosen, onChoose }: { filters: TableFilter[]; chosen: Record<string, string | undefined>; onChoose: (id: string, option: string) => void }) {
  return (
    <>
      {filters.map((f) => (
        <ToggleGroup key={f.id} type="single" variant="outline" size="sm" aria-label={f.label} value={chosen[f.id] ?? initialOption(f)} onValueChange={(v) => v && onChoose(f.id, v)}>
          {f.options.map((o) => (
            <ToggleGroupItem key={o.label} value={o.label} className="px-2.5 text-xs">
              {o.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ))}
    </>
  )
}
