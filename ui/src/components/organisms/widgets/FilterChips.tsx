import { Filter, X } from "lucide-react"

/** The stat/chart filters currently narrowing a widget, each removable. */
export function FilterChips({ active, onClear }: { active: { id: string; label: string }[]; onClear: (id: string) => void }) {
  if (!active.length) return null
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Filter aria-hidden className="size-3 text-muted-foreground" />
      {active.map((f) => (
        <button
          key={f.id}
          type="button"
          onClick={() => onClear(f.id)}
          aria-label={`Remove filter ${f.label}`}
          className="flex h-5 items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-2 text-[11px] leading-none font-medium hover:bg-primary/10"
        >
          {f.label} <X className="size-3" />
        </button>
      ))}
    </div>
  )
}
