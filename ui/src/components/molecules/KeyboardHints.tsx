import { Fragment } from "react"
import { Kbd } from "@/components/atoms/Kbd"
import { cn } from "@/lib/utils"

export interface KeyHint {
  /** Key caps shown together, e.g. ["↑", "↓"] or ["Shift", "F10"]. */
  keys: string[]
  label: string
  /** Joins the caps with "+" instead of showing them as alternatives. */
  chord?: boolean
}

/** A one-line legend of the shortcuts available in the focused surface. */
export function KeyboardHints({ hints, className }: { hints: KeyHint[]; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground", className)}>
      {hints.map((h) => (
        // Keyed by the keys too: two of them can share a label ("Enter close", "Esc close").
        <span key={`${h.keys.join("+")} ${h.label}`} className="inline-flex items-center gap-1 whitespace-nowrap">
          {h.keys.map((k, i) => (
            <Fragment key={k}>
              {h.chord && i > 0 && <span className="text-muted-foreground/60">+</span>}
              <Kbd>{k}</Kbd>
            </Fragment>
          ))}
          <span>{h.label}</span>
        </span>
      ))}
    </div>
  )
}
