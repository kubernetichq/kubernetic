import { ExternalLink, X } from "lucide-react"
import type { Intent } from "@/api/idp"
import type { PortForward } from "@/api/types"
import { CopyButton } from "@/components/atoms/CopyButton"
import { StatusDot } from "@/components/atoms/StatusBadge"
import { Button } from "@/components/ui/button"
import { forwardAddress, forwardUrl } from "@/lib/portForward"

const PHASE: Record<PortForward["phase"], Intent> = { Starting: "info", Active: "good", Reconnecting: "warning", Failed: "critical" }

/**
 * The user's port forwards: each local address, opened in a new tab or
 * copied, what it goes to, and why it is reconnecting or failed (else the
 * last connection that failed); each stopped with its ×.
 */
export function PortForwardList({ forwards, onStop }: { forwards: PortForward[]; onStop: (f: PortForward) => void }) {
  if (!forwards.length) return <p className="px-3 py-4 text-center text-sm text-muted-foreground">No ports forwarded.</p>
  return (
    <ul className="divide-y">
      {forwards.map((f) => {
        const note = f.message ?? f.lastError
        return (
          <li key={f.id} className="flex items-start gap-2 px-3 py-2">
            <StatusDot intent={PHASE[f.phase]} className="mt-1.5" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                {f.localPort ? (
                  <a href={forwardUrl(f)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-sm hover:underline" title={`Open ${forwardUrl(f)}`}>
                    {forwardAddress(f)}
                    <ExternalLink className="size-3 text-muted-foreground" />
                  </a>
                ) : (
                  <span className="font-mono text-sm text-muted-foreground">starting…</span>
                )}
                {f.localPort > 0 && <CopyButton text={forwardAddress(f)} />}
                {f.phase !== "Active" && <span className="text-xs text-muted-foreground">{f.phase}</span>}
              </div>
              <div className="truncate text-xs text-muted-foreground" title={`${f.target.cluster} / ${f.target.namespace}${f.pod ? `, pod ${f.pod}:${f.podPort}` : ""}`}>
                → {f.target.object}:{f.target.port} <span className="opacity-70">in {f.target.cluster} / {f.target.namespace}</span>
              </div>
              {note && (
                <div className={`line-clamp-2 text-xs ${f.message ? "text-status-warning" : "text-muted-foreground"}`} title={note}>
                  {note}
                </div>
              )}
            </div>
            <Button variant="ghost" size="icon" className="size-6 shrink-0" aria-label={`Stop forwarding ${forwardAddress(f)}`} title="Stop" onClick={() => onStop(f)}>
              <X className="size-3.5" />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}
