import type { ReactNode } from "react"
import type { Intent } from "@/api/idp"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { toneOf, type Tone } from "@/lib/ratio"
import { cn } from "@/lib/utils"

/** More than these are a bar: boxes past it are counted, not seen. */
const MAX_BOXES = 10

/** Filled or hollow says it without the color. */
const HOLLOW: Record<Tone, string> = { warning: "border-status-warning", critical: "border-status-critical", neutral: "border-muted-foreground/60" }

/** One of them: filled once ready, else hollow, in the color of why not. */
export function ReadyBox({ ready, tone }: { ready: boolean; tone: Tone }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-[2px]", ready ? "bg-status-good" : cn("border-[1.5px]", HOLLOW[tone]))} />
}

/**
 * Ready of wanted (`2/3`) as a box each, those ready first and filled, the
 * rest hollow: which one isn't ready is not said by its place. Over ten are a bar
 * of the same look, and none wanted (scaled to zero) is a dash. More ready
 * than wanted (a rollout) are all drawn. The
 * figure is on hover, with `details` under it, rendered only while that is
 * open.
 */
export function RatioBoxes({ ready, want, of = "ready", intent, intentOfOne, details }: { ready: number; want: number; /** What they are, said after the figure on hover: `ready`, `completions`. */ of?: string; /** How the object's status reads: the color of what isn't ready. */ intent?: Intent; /** A failure it reads as is one's alone (a pod's status is one container's): the others, which may have ended well, are gray. */ intentOfOne?: boolean; details?: ReactNode }) {
  const tone = toneOf(intent, ready)
  const total = Math.max(ready, want)
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>
        <span tabIndex={0} aria-label={`${ready} of ${want} ${of}`} className={cn("inline-flex min-h-4 items-center gap-1 align-middle", total === 0 && "text-muted-foreground")}>
          {total === 0 ? (
            "-"
          ) : total <= MAX_BOXES ? (
            Array.from({ length: total }, (_, i) => <ReadyBox key={i} ready={i < ready} tone={intentOfOne && tone === "critical" && i > ready ? "neutral" : tone} />)
          ) : (
            // As wide as ten boxes; what isn't ready is never too little to see.
            <span aria-hidden className="flex h-2 w-29 gap-0.5">
              {ready > 0 && <span className="rounded-[2px] bg-status-good" style={{ flex: `${ready} 1 0` }} />}
              {ready < want && <span className={cn("min-w-2 rounded-[2px] border-[1.5px]", HOLLOW[tone])} style={{ flex: `${want - ready} 1 0` }} />}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-[min(42rem,var(--radix-tooltip-content-available-width))] flex-col items-start gap-1">
        <span>
          {ready} of {want} {of}
        </span>
        {details}
      </TooltipContent>
    </Tooltip>
  )
}
