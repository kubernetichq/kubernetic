import type { ReactNode } from "react"
import { Navigate } from "react-router"
import { useClusters } from "@/api/idpHooks"
import { onboardingSkipped } from "@/lib/onboarding"
import { paths } from "@/lib/routing"

/**
 * Sends everyone to the welcome screen while the hub serves Clusters but
 * holds none: installed, nothing registered. Not before an install, when the
 * IDP stands in for the hub's `Cluster`, nor when the user may not list them,
 * nor once they skipped it in this tab.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const { isSuccess, clusters } = useClusters()
  if (isSuccess && !clusters.length && !onboardingSkipped()) return <Navigate to={paths.welcome()} replace />
  return <>{children}</>
}
