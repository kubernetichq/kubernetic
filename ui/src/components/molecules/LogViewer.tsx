import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

function tone(line: string): string {
  if (/"level":"error"|panic:|\bERROR\b|\bFATAL\b|exit status/.test(line)) return "text-red-400"
  if (/"level":"warn"|\bWARN/.test(line)) return "text-amber-300"
  return "text-zinc-200"
}

/** Terminal-style log output. Always dark, like a terminal. */
export function LogViewer({ lines, loading, emptyText = "No logs yet.", className }: { lines: string[] | undefined; loading?: boolean; emptyText?: string; className?: string }) {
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
        lines.map((l, i) => (
          <div key={i} className={cn("whitespace-pre-wrap break-all", tone(l))}>
            {l || " "}
          </div>
        ))
      )}
    </div>
  )
}
