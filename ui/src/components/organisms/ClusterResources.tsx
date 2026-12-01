import { ChevronRight } from "lucide-react"
import { useMemo, useState } from "react"
import { Link } from "react-router"
import { useDiscovery } from "@/api/hooks"
import type { ResourceType } from "@/api/types"
import { DynamicIcon, iconForKind } from "@/components/atoms/DynamicIcon"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { ErrorState } from "@/components/molecules/ErrorState"
import { SearchInput } from "@/components/molecules/SearchInput"
import { Skeleton } from "@/components/ui/skeleton"
import { paths } from "@/lib/routing"
import { useWidthSteps } from "@/lib/widthSteps"

/** Two columns from 42rem of its own width, three from 64rem (Tailwind's `@2xl`, `@5xl`). */
const STEPS = { two: 42, three: 64 } as const
const COLUMNS = "[[data-two]:not([data-three])>&]:columns-2 [[data-three]>&]:columns-3"
const GRID_COLUMNS = "[[data-two]:not([data-three])>&]:grid-cols-2 [[data-three]>&]:grid-cols-3"

/**
 * Every API resource a cluster serves — built-ins and CRDs alike. Nothing here
 * is configured: it is `kubectl api-resources`, clickable.
 */
export function ClusterResources({ cluster }: { cluster: string }) {
  const [q, setQ] = useState("")
  const discovery = useDiscovery(cluster)
  const steps = useWidthSteps<HTMLDivElement>(STEPS)

  const groups = useMemo(() => {
    const m = new Map<string, ResourceType[]>()
    const needle = q.toLowerCase()
    for (const t of discovery.data ?? []) {
      if (needle && ![t.kind, t.resource, t.group, ...(t.shortNames ?? [])].some((s) => s.toLowerCase().includes(needle))) continue
      const key = t.group || "core"
      m.set(key, [...(m.get(key) ?? []), t])
    }
    return [...m].sort(([a], [b]) => (a === "core" ? -1 : b === "core" ? 1 : a.localeCompare(b)))
  }, [discovery.data, q])

  if (discovery.isError) return <ErrorState error={discovery.error} />
  return (
    // Columns by its own width, never the window's: in the details panel it is only as wide as the panel.
    <div ref={steps} className="flex flex-col gap-4">
      <SearchInput value={q} onChange={setQ} placeholder="Filter resource types (kind, group, short name)…" className="max-w-md" />
      {discovery.isPending ? (
        <div className={`grid grid-cols-1 gap-3 ${GRID_COLUMNS}`}>{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-40 rounded-xl" />)}</div>
      ) : (
        <div className={`columns-1 gap-4 ${COLUMNS}`}>
          {groups.map(([group, types]) => (
            <section key={group} className="mb-4 break-inside-avoid rounded-xl border bg-card p-3">
              <h2 className="mb-2 text-xs font-semibold text-muted-foreground">
                <Link to={paths.exploreGroup(cluster, types[0].group)} className="flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-accent hover:text-foreground">
                  {/* A long group is cut, all of it on hover: the badge and the chevron keep their place. */}
                  <TruncatedText text={group} className="min-w-0 font-mono" />
                  {!types[0].builtin && <span className="shrink-0 rounded border px-1 text-[10px] tracking-wide uppercase">CRD</span>}
                  <ChevronRight className="ml-auto size-3.5 shrink-0" />
                </Link>
              </h2>
              <ul>
                {types.map((t) => (
                  <li key={t.resource}>
                    <Link to={paths.list({ cluster, group: t.group, version: t.version, resource: t.resource })} className="flex items-center gap-2 rounded-md px-1 py-1.5 text-sm hover:bg-accent">
                      <DynamicIcon name={iconForKind(t.kind, t.group)} className="shrink-0 text-muted-foreground" />
                      {/* The kind and its short name are one line of text, cut from the right: the short name goes first, then the kind, never the version. */}
                      <TruncatedText text={t.kind} className="min-w-0">
                        <span>
                          {t.kind}
                          {t.shortNames?.[0] && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{t.shortNames[0]}</span>}
                        </span>
                      </TruncatedText>
                      <span className="ml-auto shrink-0 font-mono text-[11px] whitespace-nowrap text-muted-foreground">{t.version}{t.namespaced ? "" : " · cluster"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
