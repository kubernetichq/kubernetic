import { CopyButton } from "@/components/atoms/CopyButton"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"

/**
 * A metrics chart's title, saying on hover the PromQL behind it as sent
 * (templates filled in, the range's step included), each query on one line
 * that scrolls sideways, to copy. Dotted, as every hint is.
 */
export function MetricsTitle({ title, queries }: { title: string; queries?: string[] }) {
  if (!queries?.length) return <>{title}</>
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <span tabIndex={0} className="cursor-default underline decoration-muted-foreground/50 decoration-dotted underline-offset-4">
          {title}
        </span>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="flex w-[32rem] max-w-[calc(var(--screen-vw)-2rem)] flex-col gap-1.5 p-3 font-normal">
        <h4 className="text-xs font-medium text-muted-foreground">{queries.length > 1 ? "Prometheus queries" : "Prometheus query"}</h4>
        {queries.map((q, i) => (
          <div key={i} className="flex items-center gap-1 rounded-md bg-muted/60 py-1 pr-1 pl-2">
            <pre className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs whitespace-pre">{q}</pre>
            <CopyButton text={q} />
          </div>
        ))}
      </HoverCardContent>
    </HoverCard>
  )
}
