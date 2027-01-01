import { Check, X } from "lucide-react"

/** Yes or no as a mark, neither colored as good or bad: which is depends on what it is of. No is quiet, and unlike the dash of a value that isn't there. */
export function YesNo({ value }: { value: unknown }) {
  const text = String(value ?? "").toLowerCase()
  if (text === "true") return <Check role="img" aria-label="Yes" className="inline size-4 align-text-bottom" />
  if (text === "false") return <X role="img" aria-label="No" className="inline size-3.5 align-text-bottom text-muted-foreground/60" />
  return <span className="text-muted-foreground">{text ? String(value) : "—"}</span>
}
