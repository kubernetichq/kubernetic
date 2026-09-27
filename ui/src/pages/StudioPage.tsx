import { useParams } from "react-router"
import { useAccess } from "@/api/hooks"
import { usePage } from "@/api/idpHooks"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageBuilder } from "@/components/organisms/studio/PageBuilder"
import { Skeleton } from "@/components/ui/skeleton"

/** Edit a Page CR visually. Requires an AccessPolicy with `ui.studio: true`. */
export function StudioPage() {
  const { page: name } = useParams()
  const access = useAccess()
  const page = usePage(name)
  if (page.isPending || !access) return <Skeleton className="m-6 h-[calc(var(--screen-vh)*0.8)]" />
  if (page.isError) return <ErrorState error={page.error} className="mt-20" />
  if (!access.studio) return <EmptyState className="mt-20" icon="palette" title="The Studio isn't enabled for you" description="Ask a platform admin for an AccessPolicy with ui.studio: true." />
  return <PageBuilder key={page.data.metadata.uid} page={page.data} />
}
