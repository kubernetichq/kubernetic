import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef } from "react"
import { useClusters } from "@/api/idpHooks"
import { glob } from "@/lib/access"

/**
 * Whether a query's key names one of `clusters`, or a fan-out's pattern
 * (`*`, `prod-*`) that matches one. Keys hold the cluster as one of their
 * strings (`queryKeys`), wherever it sits.
 */
export function namesCluster(key: readonly unknown[], clusters: string[]): boolean {
  return key.some((part) => typeof part === "string" && clusters.some((c) => part === c || (part.includes("*") && glob(part, c))))
}

/**
 * Fetches again what was read of a cluster once its phase changes (Ready to
 * Unreachable, or back): the status controller probes a cluster at once when
 * what reaches it changes (a sign-in, an edited kubeconfig), and cached
 * queries, which never go stale, would otherwise keep showing what they got
 * before: data from a login that has expired, or a fan-out's error for a
 * cluster that answers again, which no watch is there to clear.
 */
export function ClusterChanges() {
  const client = useQueryClient()
  const { clusters } = useClusters()
  const phases = useRef(new Map<string, string | undefined>())
  useEffect(() => {
    const changed: string[] = []
    for (const c of clusters) {
      const name = c.metadata.name
      const phase = c.status?.phase
      if (phases.current.has(name) && phases.current.get(name) !== phase) changed.push(name)
      phases.current.set(name, phase)
    }
    if (changed.length) client.invalidateQueries({ predicate: (q) => namesCluster(q.queryKey, changed) })
  }, [clusters, client])
  return null
}
