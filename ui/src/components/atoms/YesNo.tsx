import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Yes or no as a checkbox, ticked or empty, to read and not to click. Neither
 * is colored as good or bad: which is depends on what it is of. Empty is
 * quiet, and unlike the dash of a value that isn't there.
 */
export function YesNo({ value }: { value: unknown }) {
  const text = String(value ?? "").toLowerCase()
  if (text !== "true" && text !== "false") return <span className="text-muted-foreground">{text ? String(value) : "-"}</span>
  const yes = text === "true"
  return (
    <span
      role="img"
      aria-label={yes ? "Yes" : "No"}
      className={cn("inline-flex size-3.5 items-center justify-center rounded-[4px] border align-text-bottom", yes ? "border-muted-foreground bg-muted-foreground text-card" : "border-muted-foreground/40")}
    >
      {yes && <Check aria-hidden className="size-3" strokeWidth={3} />}
    </span>
  )
}
