import { useParams } from "react-router"
import { useAccess, useResource } from "@/api/hooks"
import { IDP_TYPES, usePage } from "@/api/idpHooks"
import type { ResourceView } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageBuilder } from "@/components/organisms/studio/PageBuilder"
import { ViewBuilder } from "@/components/organisms/studio/ViewBuilder"
import { Skeleton } from "@/components/ui/skeleton"

const loading = <Skeleton className="m-6 h-[calc(var(--screen-vh)*0.8)]" />
const disabled = <EmptyState className="mt-20" icon="palette" title="The Studio isn't enabled for you" description="Ask a platform admin for an AccessPolicy with ui.studio: true." />

/** Edit a Page CR visually. Requires an AccessPolicy with `ui.studio: true`. */
export function StudioPage() {
  const { page: name } = useParams()
  const access = useAccess()
  const page = usePage(name)
  if (page.isPending || !access) return loading
  if (page.isError) return <ErrorState error={page.error} className="mt-20" />
  if (!access.studio) return disabled
  return <PageBuilder key={page.data.metadata.uid} page={page.data} />
}

/** Edit a ResourceView CR visually, as a Page is. */
export function StudioViewPage() {
  const { view: name } = useParams()
  const access = useAccess()
  const view = useResource(name ? { ...IDP_TYPES.resourceViews, name } : null)
  if (view.isPending || !access) return loading
  if (view.isError) return <ErrorState error={view.error} className="mt-20" />
  if (!access.studio) return disabled
  return <ViewBuilder key={view.data.metadata.uid} view={view.data as ClusterObject<ResourceView>} />
}
