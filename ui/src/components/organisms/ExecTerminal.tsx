import { useExecStatus, type ExecConnection } from "@/api/execConnection"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Terminal } from "@/components/molecules/Terminal"
import { cn } from "@/lib/utils"

export const execTitle = (conn: ExecConnection) => `${conn.ref.name} › ${conn.container}`

/**
 * One shell, whatever state it is in. Its view may remount (the panel moving
 * in and out of the page); the connection replays its output to each.
 * Sized by `className`; the terminal fills what is left.
 */
export function ExecTerminal({ conn, focused, focusKey, className }: { conn: ExecConnection; focused?: boolean; focusKey?: unknown; className?: string }) {
  const state = useExecStatus(conn)
  return (
    <div className={cn("flex min-h-0 flex-col gap-2", className)}>
      {state.status === "error" ? (
        <ErrorState error={state.error} className="min-h-0 flex-1 justify-center rounded-lg border" />
      ) : state.status === "connecting" ? (
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-lg border bg-zinc-950 font-mono text-xs text-zinc-500">Connecting to {conn.ref.name}…</div>
      ) : (
        <Terminal session={conn} readOnly={state.status === "exited"} focused={focused} focusKey={focusKey} className="h-auto min-h-0 flex-1" />
      )}
      {state.status === "exited" && <p className="text-xs text-muted-foreground">Session ended{state.code ? ` with exit code ${state.code}` : ""}.</p>}
    </div>
  )
}
