import type { ClusterEnvironment } from "@/api/idp"
import { cn } from "@/lib/utils"

const ENV: Record<ClusterEnvironment, { label: string; className: string }> = {
  production: { label: "prod", className: "bg-status-critical/10 text-foreground border-status-critical/30" },
  staging: { label: "stg", className: "bg-status-warning/15 text-foreground border-status-warning/40" },
  development: { label: "dev", className: "bg-status-info/10 text-foreground border-status-info/25" },
  management: { label: "hub", className: "bg-muted text-foreground border-border" },
}

/** A cluster name, marked with its environment so production is never mistaken for staging. */
export function ClusterBadge({ name, environment, className }: { name: string; environment?: ClusterEnvironment; className?: string }) {
  const env = environment ? ENV[environment] : undefined
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}>
      {env && <span className={cn("rounded border px-1 text-[10px] leading-4 font-semibold tracking-wide uppercase", env.className)}>{env.label}</span>}
      <span className="font-mono text-xs">{name}</span>
    </span>
  )
}
