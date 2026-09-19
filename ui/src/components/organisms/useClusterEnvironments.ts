import { useMemo } from "react"
import { useClusters } from "@/api/idpHooks"
import type { ClusterEnvironment } from "@/api/idp"

/** Maps cluster name → environment, from the Cluster CRs on the hub. */
export function useClusterEnvironments(): Record<string, ClusterEnvironment> {
  const { clusters } = useClusters()
  return useMemo(() => Object.fromEntries(clusters.map((c) => [c.metadata.name, c.spec.environment])), [clusters])
}
