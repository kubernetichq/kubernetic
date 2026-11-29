import { ChevronDown, ChevronUp } from "lucide-react"
import { useEffect, useRef, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { onWindowKey } from "@/lib/frame"

const editing = (el: Element | null) => !!el?.closest("input,textarea,select,[contenteditable='true'],.cm-editor")
const layered = (el: Element | null) => !!el?.closest("[role='dialog'],[role='alertdialog'],[role='menu'],[role='listbox']")

/** ↑/↓ step through the rows, unless a field, an editor, a menu or a table has the keys. */
export function useArrowSteps(onPrev: () => void, onNext: () => void) {
  const latest = useRef({ onPrev, onNext })
  latest.current = { onPrev, onNext }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const active = document.activeElement
      if (editing(active) || layered(active)) return
      e.preventDefault()
      ;(e.key === "ArrowUp" ? latest.current.onPrev : latest.current.onNext)()
    }
    return onWindowKey(handler)
  }, [])
}

/**
 * An object's place among the rows of the list it was opened from, for the
 * top bar: ↑/↓ to the one before and after, and which of how many it is.
 * The keys are `useArrowSteps`'.
 */
export function RowSteps({ index, count, onPrev, onNext }: { index: number; count: number; onPrev?: () => void; onNext?: () => void }) {
  return (
    <div className="flex items-center gap-1">
      <StepButton label="Previous item" shortcut="↑" disabled={!onPrev} onClick={() => onPrev?.()}>
        <ChevronUp />
      </StepButton>
      <StepButton label="Next item" shortcut="↓" disabled={!onNext} onClick={() => onNext?.()}>
        <ChevronDown />
      </StepButton>
      {/* As a table's count beside its title (`TableCount`). */}
      <span className="px-1 font-mono text-xs text-muted-foreground tabular-nums">
        {index + 1} of {count}
      </span>
    </div>
  )
}

function StepButton({ label, shortcut, disabled, onClick, children }: { label: string; shortcut: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent shortcut={shortcut}>{label}</TooltipContent>
    </Tooltip>
  )
}
