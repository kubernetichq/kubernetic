import { FileCode, LayoutTemplate, PackageX } from "lucide-react"
import { Link, useNavigate, useParams } from "react-router"
import { useAccess } from "@/api/hooks"
import type { Page, Widget } from "@/api/idp"
import { IDP_TYPES, usePage, useServedTypes } from "@/api/idpHooks"
import { scopeUses, useScreenScope } from "@/app/scope"
import { BuiltInBadge } from "@/components/atoms/BuiltInBadge"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { SplitButton } from "@/components/molecules/SplitButton"
import { currentTable, DrillProvider, TABLE_KEY } from "@/components/organisms/widgets/drill"
import { PageCanvas } from "@/components/organisms/widgets/PageCanvas"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { canSeePage } from "@/lib/access"
import { typeName, unmetRequirements } from "@/lib/requires"
import { paths } from "@/lib/routing"
import { useKeyShortcut } from "@/lib/useKeyShortcut"

const STUDIO_KEY = "e"
const RESOURCE_KEY = "r"

/** Renders a Page CR. Everything on screen comes from its spec. */
export function PageViewPage() {
  const { page: name = "home" } = useParams()
  const access = useAccess()
  const page = usePage(name)
  const navigate = useNavigate()
  const ready = page.isSuccess && !!access && canSeePage(access, name)
  const studioPath = paths.studio(name)
  const resourcePath = paths.object({ ...IDP_TYPES.pages, name })
  useKeyShortcut(STUDIO_KEY, () => navigate(studioPath), ready && !!access?.studio)
  useKeyShortcut(RESOURCE_KEY, () => navigate(resourcePath), ready)
  // The table last focused or clicked, else the first, full screen.
  const firstTable = page.data?.spec.widgets?.find((w: Widget) => w.type === "table")?.id
  useKeyShortcut(TABLE_KEY, () => navigate(paths.pageTable(name, currentTable(name) ?? firstTable!)), ready && !!firstTable)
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
        actions={
          <>
          <BuiltInBadge obj={page.data} />
          {access.studio ? (
            <SplitButton
              menuLabel="More page actions"
              tooltip={{ children: "Edit this page's widgets and layout", shortcut: STUDIO_KEY.toUpperCase() }}
              menu={
                <DropdownMenuItem asChild>
                  <Link to={resourcePath}>
                    <FileCode /> View resource
                    <DropdownMenuShortcut>{RESOURCE_KEY.toUpperCase()}</DropdownMenuShortcut>
                  </Link>
                </DropdownMenuItem>
              }
            >
              <Link to={studioPath}>
                <LayoutTemplate /> Edit in Studio
              </Link>
            </SplitButton>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="sm" variant="ghost" asChild>
                  <Link to={resourcePath}>
                    <FileCode /> View resource
                  </Link>
                </Button>
              </TooltipTrigger>
              <TooltipContent shortcut={RESOURCE_KEY.toUpperCase()}>The Page resource behind this screen</TooltipContent>
            </Tooltip>
          )}
          </>
        }
      />
      <MissingTypes page={page.data} />
      <DrillProvider page={name}>
        <PageCanvas key={name} widgets={spec.widgets ?? []} />
      </DrillProvider>
    </div>
  )
}

/** Why the page isn't in the sidebar: reached by URL, it's about a tool no cluster runs. */
function MissingTypes({ page }: { page: Page }) {
  const served = useServedTypes()
  const missing = unmetRequirements(page.spec.requires, served)
  if (!served.settled || !missing.length) return null
  return (
    <Alert>
      <PackageX />
      <AlertTitle>Not installed on any cluster</AlertTitle>
      <AlertDescription>
        <p>
          This page needs {missing.map((t, i) => <span key={typeName(t)}>{i > 0 && ", "}<code className="font-mono">{typeName(t)}</code></span>)}, which no cluster serves, so it is hidden from the sidebar and search.
        </p>
      </AlertDescription>
    </Alert>
  )
}
