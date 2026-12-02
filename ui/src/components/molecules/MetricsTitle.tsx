import { CopyButton } from "@/components/atoms/CopyButton"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { promqlTokens, type PromToken } from "@/lib/promqlHighlight"

/** A color a kind, from the palette, which steps for light and dark: metrics in the text's own. */
const TOKEN_CLASS: Record<PromToken["kind"], string> = {
  function: "text-(--viz-1)",
  keyword: "text-(--viz-7)",
  label: "text-(--viz-5)",
  string: "text-(--viz-3)",
  number: "text-(--viz-4)",
  metric: "text-foreground",
  punct: "text-muted-foreground",
}

/** PromQL, highlighted (`promqlTokens`): copying it gives the text as written. */
function PromQL({ query }: { query: string }) {
  return promqlTokens(query).map((t, i) => (
    <span key={i} className={TOKEN_CLASS[t.kind]}>
      {t.text}
    </span>
  ))
}

/** A query of a chart, and the legend that names the series it returns, as written (`{{metric.pod}}`). */
export interface ChartQuery {
  query: string
  legend?: string
}

/**
 * A metrics chart's title, saying on hover the PromQL behind it as sent
 * (templates filled in, the range's step included), highlighted and
 * wrapped, to copy, each with its legend: which lines it draws. Dotted, as
 * every hint is.
 */
export function MetricsTitle({ title, queries }: { title: string; queries?: ChartQuery[] }) {
  if (!queries?.length) return <>{title}</>
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <span tabIndex={0} className="cursor-default underline decoration-muted-foreground/50 decoration-dotted underline-offset-4">
          {title}
        </span>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="flex w-[44rem] max-w-[calc(var(--screen-vw)-2rem)] flex-col gap-1.5 p-3 font-normal">
        <h4 className="text-xs font-medium text-muted-foreground">{queries.length > 1 ? "Prometheus queries" : "Prometheus query"}</h4>
        {queries.map(({ query, legend }, i) => (
          <div key={i} className="flex flex-col gap-1 rounded-md bg-muted/60 py-1 pr-1 pl-2">
            <div className="flex items-start gap-1">
              {/* Wrapped at its spaces, else wherever a long name or matcher needs; a very long one scrolls down. */}
              <pre className="max-h-48 min-w-0 flex-1 overflow-y-auto py-1 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                <PromQL query={query} />
              </pre>
              <CopyButton text={query} />
            </div>
            {legend && (
              <p className="flex min-w-0 items-baseline gap-2 border-t border-border/60 py-1 text-xs">
                <span className="shrink-0 text-muted-foreground">Legend</span>
                <code className="min-w-0 font-mono [overflow-wrap:anywhere] select-text">{legend}</code>
              </p>
            )}
          </div>
        ))}
      </HoverCardContent>
    </HoverCard>
  )
}
