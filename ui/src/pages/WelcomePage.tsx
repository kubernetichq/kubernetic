import { Navigate, useNavigate } from "react-router"
import { useClusterCandidates } from "@/api/hooks"
import { HUB_CLUSTER } from "@/api/idp"
import { useClusters } from "@/api/idpHooks"
import { ClusterAllowance } from "@/components/molecules/ClusterAllowance"
import { ErrorState } from "@/components/molecules/ErrorState"
import { ClusterSetupForm } from "@/components/organisms/ClusterSetupForm"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { skipOnboarding } from "@/lib/onboarding"
import { paths } from "@/lib/routing"

/**
 * Onboarding, while the hub holds no `Cluster` (right after an install): the
 * user registers the hub, as themselves, choosing its details and its
 * monitoring from what discovery finds when they ask. Then on to the others,
 * if the IDP reaches any by name. Skipping it lasts for the browser tab.
 */
export function WelcomePage() {
  const navigate = useNavigate()
  const clusters = useClusters()
  const candidates = useClusterCandidates()
  const hub = candidates.data?.filter((c) => c.hub) ?? []
  const more = (candidates.data?.length ?? 0) > 1

  // Only while there is nothing registered: the stand-in hub (nothing installed) or a real one means it's done.
  if (clusters.isSuccess && clusters.clusters.length) return <Navigate to={paths.home()} replace />

  return (
    <main className="flex min-h-(--screen-svh) justify-center bg-background px-4 py-12">
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Welcome to Kubernetic</h1>
          <p className="text-sm text-muted-foreground">
            The portal is installed on <span className="font-mono">{HUB_CLUSTER}</span>, but no cluster is registered yet. Start with the hub itself: it holds the
            portal's own resources. Everything below runs as you, with your own credentials, and nothing is saved until you register.
          </p>
          <ClusterAllowance />
        </header>
        <div className="rounded-lg border bg-card p-6">
          {candidates.isPending ? (
            <Skeleton className="h-72" />
          ) : candidates.isError ? (
            <ErrorState error={candidates.error} />
          ) : (
            <ClusterSetupForm candidates={hub} onRegistered={() => navigate(more ? paths.newCluster() : paths.home(), { replace: true })} />
          )}
        </div>
        <div className="flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              skipOnboarding()
              navigate(paths.home(), { replace: true })
            }}
          >
            Skip for now
          </Button>
        </div>
      </div>
    </main>
  )
}
