import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** A line of output, or one tagged with where it came from (a pod, when several are merged). */
export type LogLine = string | { text: string; source: string }

function tone(line: string): string {
  if (/"level":"error"|panic:|\bERROR\b|\bFATAL\b|exit status/.test(line)) return "text-red-400"
  if (/"level":"warn"|\bWARN/.test(line)) return "text-amber-300"
  return "text-zinc-200"
}

// Red and amber are taken by severity.
const SOURCE_TONES = ["text-sky-400", "text-violet-400", "text-emerald-400", "text-fuchsia-400", "text-cyan-300", "text-lime-300"]

/** A colour per source, by name so it holds across refreshes; up to six never share one. */
function sourceTones(lines: LogLine[]): Map<string, string> {
  const sources = [...new Set(lines.flatMap((l) => (typeof l === "string" ? [] : [l.source])))].sort()
  return new Map(sources.map((s, i) => [s, SOURCE_TONES[i % SOURCE_TONES.length]]))
}

/** Terminal-style log output. Always dark, like a terminal. */
export function LogViewer({ lines, loading, emptyText = "No logs yet.", className }: { lines: LogLine[] | undefined; loading?: boolean; emptyText?: string; className?: string }) {
  const tones = sourceTones(lines ?? [])
  return (
    <div className={cn("h-[480px] overflow-auto rounded-lg border bg-zinc-950 p-3 font-mono text-[12px] leading-5", className)} role="log" aria-live="polite">
      {loading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-3 bg-zinc-800" style={{ width: `${50 + ((i * 37) % 45)}%` }} />
          ))}
        </div>
      ) : !lines?.length ? (
        <p className="text-zinc-500">{emptyText}</p>
      ) : (
        lines.map((l, i) => {
          const text = typeof l === "string" ? l : l.text
          return (
            <div key={i} className={cn("whitespace-pre-wrap break-all", tone(text))}>
              {typeof l !== "string" && <span className={cn("mr-2 select-none", tones.get(l.source))}>{l.source}</span>}
              {text || " "}
            </div>
          )
        })
      )}
    </div>
  )
}
