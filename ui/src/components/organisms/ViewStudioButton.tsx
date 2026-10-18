import { LayoutTemplate } from "lucide-react"
import { Link } from "react-router"
import { useAccess } from "@/api/hooks"
import { useView, useViews } from "@/api/idpHooks"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { paths } from "@/lib/routing"

/**
 * A list's way into the Studio for its type: "Edit view" when the type has
 * one, else "Create view". Only for those the Studio is shared with.
 */
export function ViewStudioButton({ group, resource }: { group: string; resource: string }) {
  const view = useView(group, resource)
  // None until the views are in: only then is "Create view" what it says.
  const viewsLoaded = useViews().isSuccess
  const access = useAccess()
  if (!access?.studio || (!view && !viewsLoaded)) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="sm" variant="ghost" asChild>
          <Link to={view ? paths.studioView(view.metadata.name) : paths.newView({ group, resource })}>
            <LayoutTemplate /> {view ? "Edit view" : "Create view"}
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{view ? "Edit this type's columns, tabs and actions in the Studio" : "Give this type its own columns, tabs and actions in the Studio"}</TooltipContent>
    </Tooltip>
  )
}
