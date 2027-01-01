import { useAgeText } from "@/lib/clock"
import { countAgeOf } from "@/lib/ratio"
import { cn } from "@/lib/utils"
import { TruncatedText } from "./TruncatedText"

const RECENT = 3_600_000

/**
 * A count and when it last went up, as `kubectl get` prints a pod's restarts
 * (`14 (2m ago)`), which counts on from `printedAt`: amber while that was
 * within the hour, plain once it has settled, quiet at none.
 */
export function CountAge({ text, printedAt }: { text: string; printedAt?: string }) {
  const parsed = countAgeOf(text, printedAt)
  // Renders again as the age changes, by the minute up to ten hours: so the amber ends on time.
  const age = useAgeText(parsed?.at)
  if (!parsed || (parsed.count > 0 && text.includes("(") && !age)) return <TruncatedText text={text} />
  const recent = parsed.at !== undefined && Date.now() - parsed.at < RECENT
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className={cn(!parsed.count && "text-muted-foreground", recent && "font-medium text-amber-600 dark:text-amber-400")}>{parsed.count}</span>
      {age && <span className="text-xs text-muted-foreground"> {age} ago</span>}
    </span>
  )
}
