import { Link, useNavigate } from "react-router"
import { useClusterCandidates } from "@/api/hooks"
import { LOCAL_MODE } from "@/api/idp"
import { IDP_TYPES, useClusters } from "@/api/idpHooks"
import { ClusterAllowance } from "@/components/molecules/ClusterAllowance"
import { ErrorState } from "@/components/molecules/ErrorState"
import { EXPLORE_ICON } from "@/components/atoms/DynamicIcon"
import { PageHeader } from "@/components/molecules/PageHeader"
import { ClusterSetupForm } from "@/components/organisms/ClusterSetupForm"
import { Skeleton } from "@/components/ui/skeleton"
import { paths } from "@/lib/routing"

/**
 * Registers another cluster the IDP reaches by name: in kubeconfig mode, a
 * context of the kubeconfig. A cluster reached by its server (oidc mode) is
 * registered with its `Cluster`'s YAML instead, and gets its monitoring from
 * its page once registered: the IDP dials no server a `Cluster` doesn't name.
 */
export function NewClusterPage() {
  const navigate = useNavigate()
  const clusters = useClusters()
  const candidates = useClusterCandidates()
  const registered = new Set(clusters.clusters.map((c) => c.metadata.name))
  const open = (candidates.data ?? []).filter((c) => !registered.has(c.name))

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <PageHeader
        icon={EXPLORE_ICON}
        crumbs={[{ label: "Explore" }, { label: "Add cluster" }]}
        title="Add a cluster"
        description="Register a cluster with a Cluster on the hub, created as you, and choose where its metrics come from."
      />
      <ClusterAllowance />
      <div className="rounded-lg border bg-card p-6">
        {candidates.isPending || clusters.isPending ? (
          <Skeleton className="h-72" />
        ) : candidates.isError ? (
          <ErrorState error={candidates.error} />
        ) : open.length ? (
          <ClusterSetupForm key={open.map((c) => c.name).join()} candidates={open} onRegistered={(name) => navigate(paths.explore(name))} />
        ) : LOCAL_MODE ? (
          <p className="text-sm text-muted-foreground">
            Every context of your kubeconfig is a cluster already, with nothing to register. To add another, add its context to the kubeconfig and restart the portal.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Every cluster the portal reaches by name is registered. To add one by its API server, create its Cluster from YAML on the{" "}
            <Link className="underline underline-offset-2" to={paths.list(IDP_TYPES.clusters)}>
              Clusters
            </Link>{" "}
            list, then set up its monitoring from its page.
          </p>
        )}
      </div>
    </div>
  )
}
