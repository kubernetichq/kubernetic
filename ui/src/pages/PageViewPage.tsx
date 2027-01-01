import { LayoutTemplate } from "lucide-react"
import { Link, useNavigate, useParams } from "react-router"
import { useAccess } from "@/api/hooks"
import type { Widget } from "@/api/idp"
import { usePage } from "@/api/idpHooks"
import { scopeUses, useScreenScope } from "@/app/scope"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { MissingTypes } from "@/components/molecules/MissingTypes"
import { PageHeader } from "@/components/molecules/PageHeader"
import { hoveredTable, DrillProvider, TABLE_KEY } from "@/components/organisms/widgets/drill"
import { PageCanvas } from "@/components/organisms/widgets/PageCanvas"
import { STUDIO_KEY } from "@/components/organisms/ViewStudioItem"
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { canSeePage } from "@/lib/access"
import { paths } from "@/lib/routing"
import { useKeyShortcut } from "@/lib/useKeyShortcut"

/** Renders a Page CR. Everything on screen comes from its spec. */
export function PageViewPage() {
  const { page: name = "home" } = useParams()
  const access = useAccess()
  const page = usePage(name)
  const navigate = useNavigate()
  const ready = page.isSuccess && !!access && canSeePage(access, name)
  const studioPath = paths.studio(name)
  useKeyShortcut(STUDIO_KEY, () => navigate(studioPath), ready && !!access?.studio)
  // The table under the pointer, else the first, full screen.
  const firstTable = page.data?.spec.widgets?.find((w: Widget) => w.type === "table")?.id
  useKeyShortcut(TABLE_KEY, () => navigate(paths.pageTable(name, hoveredTable(name) ?? firstTable!)), ready && !!firstTable)
  useScreenScope({ uses: scopeUses(page.data?.spec.widgets) })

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
        menu={
          access.studio && (
            <DropdownMenuItem asChild>
              <Link to={studioPath}>
                <LayoutTemplate /> Open in Studio <DropdownMenuShortcut>{STUDIO_KEY.toUpperCase()}</DropdownMenuShortcut>
              </Link>
            </DropdownMenuItem>
          )
        }
      />
      <MissingTypes what="page" requires={spec.requires} hiddenFrom="the sidebar and search" />
      <DrillProvider page={name}>
        <PageCanvas key={name} widgets={spec.widgets ?? []} />
      </DrillProvider>
    </div>
  )
}
