import { useAgeText } from "@/lib/clock"
import { countAgeOf } from "@/lib/ratio"
import { cn } from "@/lib/utils"
import { TruncatedText } from "./TruncatedText"

/**
 * A count and when it last went up, as `kubectl get` prints a pod's restarts
 * (`14 (2m ago)`), which counts on from `printedAt`. Quiet at none.
 */
export function CountAge({ text, printedAt }: { text: string; printedAt?: string }) {
  const parsed = countAgeOf(text, printedAt)
  const age = useAgeText(parsed?.at)
  if (!parsed || (parsed.count > 0 && text.includes("(") && !age)) return <TruncatedText text={text} />
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className={cn(!parsed.count && "text-muted-foreground")}>{parsed.count}</span>
      {age && <span className="text-xs text-muted-foreground"> {age} ago</span>}
    </span>
  )
}
