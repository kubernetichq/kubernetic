import type { ReactNode } from "react"
import { Link, useParams } from "react-router"
import { useAccess } from "@/api/hooks"
import type { Page, TableWidget, Widget } from "@/api/idp"
import { usePage } from "@/api/idpHooks"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { canSeePage } from "@/lib/access"
import { paths } from "@/lib/routing"

/**
 * Loads the Page and its table the URL names (`/p/<page>/<widget>…`), for the
 * screens under a Page, once the user may see it and the table is there.
 */
export function PageTableGate({ children }: { children: (page: Page, widget: TableWidget) => ReactNode }) {
  const { page: pageName = "", widget: widgetId = "" } = useParams()
  const access = useAccess()
  const page = usePage(pageName)

  if (page.isPending || !access) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-4 w-64" />
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-64" />
      </div>
    )
  }
  if (page.isError) return <ErrorState error={page.error} />
  if (!canSeePage(access, pageName)) {
    return <EmptyState icon="shield" title="This page isn't shared with you" description={`None of your access policies (${access.policies.join(", ") || "none"}) include the page “${pageName}”.`} />
  }
  const widgets: Widget[] = page.data.spec.widgets ?? []
  const widget = widgets.find((w): w is TableWidget => w.id === widgetId && w.type === "table")
  if (!widget) {
    return (
      <EmptyState
        title={`No table “${widgetId}” on this page`}
        description={`${page.data.spec.title} has no table of that name any more.`}
        action={<Button variant="outline" size="sm" asChild><Link to={paths.page(pageName)}>Back to {page.data.spec.title}</Link></Button>}
      />
    )
  }
  return <>{children(page.data, widget)}</>
}

/** The table's name in breadcrumbs: its title, else its resource. */
export const tableLabel = (widget: TableWidget) => widget.title ?? widget.query.resource
