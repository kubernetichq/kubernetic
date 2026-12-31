import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useAgeText } from "@/lib/clock"
import { cronText, nextRun } from "@/lib/cron"
import { CopyButton } from "./CopyButton"

/** A cron expression, hovering says it in words. */
export function CronText({ expression, zone }: { expression: string; zone?: string }) {
  const text = cronText(expression, zone)
  const shown = <span className="font-mono text-xs whitespace-nowrap">{expression}</span>
  if (!text) return shown
  return (
    <Tooltip hoverable>
      <TooltipTrigger asChild>{shown}</TooltipTrigger>
      <TooltipContent className="gap-2 pr-1.5">
        <span>{text}</span>
        <CopyButton text={expression} />
      </TooltipContent>
    </Tooltip>
  )
}

/** What the expression being typed says, and when it would next run. Nothing for one that can't be read. */
export function CronHint({ expression }: { expression: string }) {
  const next = useAgeText(nextRun(expression))
  const text = cronText(expression)
  if (!text && !next) return null
  return (
    <span className="text-foreground">
      {[text, next && `${text ? "next" : "Next"} ${next}`].filter(Boolean).join(", ")}.
    </span>
  )
}
