import { ExternalLink } from "lucide-react"
import { Link } from "react-router"
import { CopyButton } from "@/components/atoms/CopyButton"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { promGraphUrl, sourceNameFor, type MetricsOrigin } from "@/lib/metricsSource"
import { paths } from "@/lib/routing"

/** Where a chart's metrics come from: what it asked, of which Prometheus on each cluster, over how long. */
export interface MetricsProvenance {
  /** The PromQL as sent: templates filled in, the range's step included. */
  queries: string[]
  origins: MetricsOrigin[]
  /** The time range, in seconds. */
  seconds: number
}

/**
 * A metrics chart's title, saying on hover where its numbers come from: each
 * cluster's Prometheus (its Service or Route, opening its screen; a Route's
 * also opening the query in its own UI, which the browser reaches), and the
 * PromQL, to copy. Dotted, as every hint is.
 */
export function MetricsTitle({ title, provenance }: { title: string; provenance?: MetricsProvenance }) {
  if (!provenance?.origins.length || !provenance.queries.length) return <>{title}</>
  const { queries, origins, seconds } = provenance
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <span tabIndex={0} className="cursor-default underline decoration-muted-foreground/50 decoration-dotted underline-offset-4">
          {title}
        </span>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="flex w-[32rem] max-w-[calc(var(--screen-vw)-2rem)] flex-col gap-3 p-3 font-normal">
        <section className="flex flex-col gap-1.5">
          <h4 className="text-xs font-medium text-muted-foreground">{origins.some((o) => o.target.kind === "thanos") ? "From Prometheus (Thanos)" : "From Prometheus"}</h4>
          {/* A row a cluster, its columns lined up across them. */}
          <ul className="grid max-h-40 grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-1 overflow-y-auto">

            {origins.map(({ cluster, target }) => {
              const route = target.route
              const ref = route
                ? { cluster, group: "route.openshift.io", version: "v1", resource: "routes", namespace: route.namespace, name: route.name }
                : { cluster, group: "", version: "v1", resource: "services", namespace: target.service!.namespace, name: target.service!.name }
              return (
                <li key={cluster} className="col-span-3 grid grid-cols-subgrid items-center text-xs">
                  <span className="font-mono text-muted-foreground">{cluster}</span>
                  <Link to={paths.object(ref)} className="truncate font-mono underline-offset-2 hover:underline">
                    {sourceNameFor(target)}
                  </Link>
                  <span className="flex gap-2">
                    {route &&
                      queries.map((q, i) => (
                        <a
                          key={i}
                          href={promGraphUrl(route, q, seconds)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                          title="Open the query in this Prometheus"
                        >
                          Open query{queries.length > 1 ? ` ${i + 1}` : ""} <ExternalLink className="size-3" />
                        </a>
                      ))}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
        <section className="flex flex-col gap-1.5">
          <h4 className="text-xs font-medium text-muted-foreground">{queries.length > 1 ? "Queries" : "Query"}</h4>
          {queries.map((q, i) => (
            <div key={i} className="flex items-start gap-1 rounded-md bg-muted/60 p-2">
              <pre className="max-h-40 min-w-0 flex-1 overflow-auto font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{q}</pre>
              <CopyButton text={q} />
            </div>
          ))}
        </section>
      </HoverCardContent>
    </HoverCard>
  )
}
