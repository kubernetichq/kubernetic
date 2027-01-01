import type { ReactNode } from "react"
import type { Intent } from "@/api/idp"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/** More than these are a meter: boxes past it are counted, not seen. */
const MAX_BOXES = 5

type Tone = "warning" | "critical" | "neutral"

/** Filled or hollow says it without the color. */
const HOLLOW: Record<Tone, string> = { warning: "border-status-warning", critical: "border-status-critical", neutral: "border-muted-foreground/60" }
const FILL: Record<Tone, string> = { warning: "bg-status-warning", critical: "bg-status-critical", neutral: "bg-status-neutral" }

/** What isn't ready: as the object's status reads; quiet where it finished (a completed pod), else red once none is ready. */
function toneOf(intent: Intent | undefined, ready: number): Tone {
  if (intent === "critical") return "critical"
  if (intent === "info" || intent === "neutral") return "neutral"
  return intent === "warning" || ready > 0 ? "warning" : "critical"
}

/**
 * Ready of wanted (`2/3`) as a box each, those ready first and filled, the
 * rest hollow: which one isn't ready is not said by its place. Over five, or
 * with more ready than wanted (a rollout), a meter or the figure alone. The
 * figure is beside them but for `boxesOnly`, and always on hover, with
 * `details` under it, rendered only while that is open.
 */
export function RatioBoxes({ ready, want, of = "ready", intent, boxesOnly, details }: { ready: number; want: number; /** What they are, said after the figure on hover: `ready`, `completions`. */ of?: string; /** How the object's status reads: the color of what isn't ready. */ intent?: Intent; boxesOnly?: boolean; details?: ReactNode }) {
  const figure = `${ready}/${want}`
  const tone = toneOf(intent, ready)
  const boxes = want > 0 && want <= MAX_BOXES && ready <= want
  const meter = want > MAX_BOXES && ready <= want
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>
        <span tabIndex={0} aria-label={`${ready} of ${want} ${of}`} className={cn("relative inline-flex items-center gap-2 whitespace-nowrap tabular-nums", want === 0 && "text-muted-foreground")}>
          {boxes && (
            <span aria-hidden className="inline-flex items-center gap-1">
              {Array.from({ length: want }, (_, i) => (
                <span key={i} className={cn("size-2 rounded-[2px]", i < ready ? "bg-status-good" : cn("border-[1.5px]", HOLLOW[tone]))} />
              ))}
            </span>
          )}
          {/* With no boxes to show, the figure stands in for them. */}
          {!(boxes && boxesOnly) && <span>{figure}</span>}
          {meter && (
            <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 overflow-hidden rounded-full bg-muted">
              <span className={cn("block h-full rounded-full", ready === want ? "bg-status-good" : FILL[tone])} style={{ width: `${(ready / want) * 100}%` }} />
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
