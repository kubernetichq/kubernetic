import { LayoutTemplate } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"
import { useAccess } from "@/api/hooks"
import { useView, useViews } from "@/api/idpHooks"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { paths } from "@/lib/routing"

/**
 * A list's way into the Studio for its type, as an item of the screen's "…":
 * "Edit in Studio" when the type has a view, else "Create view". None for those the
 * Studio isn't shared with, so the "…" shows only when it has something.
 */
export function useViewStudioItem(group: string, resource: string): ReactNode | undefined {
  const view = useView(group, resource)
  // None until the views are in: only then is "Create view" what it says.
  const viewsLoaded = useViews().isSuccess
  const access = useAccess()
  if (!access?.studio || (!view && !viewsLoaded)) return undefined
  return (
    <DropdownMenuItem asChild>
      <Link to={view ? paths.studioView(view.metadata.name) : paths.newView({ group, resource })}>
        <LayoutTemplate /> {view ? "Edit in Studio" : "Create view"}
      </Link>
    </DropdownMenuItem>
  )
}
