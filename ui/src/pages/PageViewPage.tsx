import { FileCode, LayoutTemplate, Lock } from "lucide-react"
import { Link, useNavigate, useParams } from "react-router"
import { useAccess } from "@/api/hooks"
import { IDP_TYPES, usePage } from "@/api/idpHooks"
import { EmptyState } from "@/components/atoms/EmptyState"
import { ErrorState } from "@/components/molecules/ErrorState"
import { PageHeader } from "@/components/molecules/PageHeader"
import { SplitButton } from "@/components/molecules/SplitButton"
import { PageCanvas } from "@/components/organisms/widgets/PageCanvas"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { canSeePage } from "@/lib/access"
import { BUILT_IN_REASON, isBuiltIn } from "@/lib/k8s"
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
  // Built-in pages can't be changed, so the Studio isn't offered for them.
  const builtIn = isBuiltIn(page.data)
  useKeyShortcut(STUDIO_KEY, () => navigate(studioPath), ready && !!access?.studio && !builtIn)
  useKeyShortcut(RESOURCE_KEY, () => navigate(resourcePath), ready)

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
          {builtIn && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="outline" className="gap-1 text-muted-foreground" tabIndex={0}>
                  <Lock className="size-3" /> Built-in
                </Badge>
              </TooltipTrigger>
              <TooltipContent className="max-w-64">{BUILT_IN_REASON}</TooltipContent>
            </Tooltip>
          )}
          {access.studio && !builtIn ? (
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
      <PageCanvas key={name} widgets={spec.widgets ?? []} />
    </div>
  )
}
