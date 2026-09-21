import type { Intent } from "@/api/idp"

const GOOD = new Set([
  "running", "ready", "true", "healthy", "synced", "bound", "active", "succeeded", "completed",
  "available", "normal", "established", "issued", "connected",
])
const WARNING = new Set([
  "pending", "progressing", "containercreating", "outofsync", "unknown", "terminating", "suspended",
  "podinitializing", "degraded-partial", "scaleddown", "warning", "missing", "renewing", "dependencynotready",
])
const CRITICAL = new Set([
  "failed", "crashloopbackoff", "error", "degraded", "notready", "false", "unreachable", "imagepullbackoff",
  "errimagepull", "lost", "oomkilled", "unavailable", "expired", "forbidden",
  // Flux reasons
  "buildfailed", "reconciliationfailed", "healthcheckfailed", "artifactfailed", "installfailed", "upgradefailed",
  "authenticationfailed", "gitoperationfailed", "retriesexceeded",
])

/** Maps a status word to an intent. Unknown words are neutral. */
export function intentOf(value: unknown, overrides?: Record<string, Intent>): Intent {
  if (value == null || value === "") return "neutral"
  const s = String(value)
  if (overrides?.[s]) return overrides[s]
  const k = s.toLowerCase()
  if (GOOD.has(k)) return "good"
  if (WARNING.has(k)) return "warning"
  if (CRITICAL.has(k)) return "critical"
  return "neutral"
}
