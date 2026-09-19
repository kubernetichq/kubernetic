import { FileCode, LayoutTemplate } from "lucide-react"
import { Link, useParams } from "react-router"
import { useAccess } from "@/api/hooks"
import { IDP_TYPES, usePage } from "@/api/idpHooks"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { PageCanvas } from "@/components/organisms/widgets/PageCanvas"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { canSeePage } from "@/lib/access"
import { paths } from "@/lib/routing"

/** Renders a Page CR. Everything on screen comes from its spec. */
export function PageViewPage() {
  const { page: name = "home" } = useParams()
  const access = useAccess()
  const page = usePage(name)

  if (page.isPending || !access) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-9 w-72" />
        <div className="grid grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
        </div>
        <Skeleton className="h-72 rounded-xl" />
      </div>
    )
  }
  if (page.isError) return <ErrorState error={page.error} />
  if (!canSeePage(access, name)) {
    return <EmptyState icon="shield" title="This page isn't shared with you" description={`None of your access policies (${access.policies.join(", ") || "none"}) include the page “${name}”.`} />
  }
  const spec = page.data.spec
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={spec.title}
        description={spec.description}
        icon={spec.icon}
        actions={
          <>
            <Button size="sm" variant="ghost" asChild>
              <Link to={paths.object({ ...IDP_TYPES.pages, name })}>
                <FileCode /> YAML
              </Link>
            </Button>
            {access.studio && (
              <Button size="sm" variant="outline" asChild>
                <Link to={paths.studio(name)}>
                  <LayoutTemplate /> Edit in Studio
                </Link>
              </Button>
            )}
          </>
        }
      />
      <PageCanvas key={name} widgets={spec.widgets ?? []} />
    </div>
  )
}
