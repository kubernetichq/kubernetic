import { LayoutTemplate } from "lucide-react"
import type { ReactNode } from "react"
import { Link, useNavigate } from "react-router"
import { useAccess } from "@/api/hooks"
import { useView, useViews } from "@/api/idpHooks"
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import { paths } from "@/lib/routing"
import { useKeyShortcut } from "@/lib/useKeyShortcut"

/** A screen's way into the Studio, from its "…" or by key: a Page's and a list's alike. */
export const STUDIO_KEY = "e"

/**
 * A list's way into the Studio for its type, as an item of the screen's "…"
 * and the key E: "Edit in Studio" when the type has a view, else "Create
 * view". None for those the Studio isn't shared with, so the "…" shows only
 * when it has something.
 */
export function useViewStudioItem(group: string, resource: string, enabled = true): ReactNode | undefined {
  const view = useView(group, resource)
  // None until the views are in: only then is "Create view" what it says.
  const viewsLoaded = useViews().isSuccess
  const access = useAccess()
  const navigate = useNavigate()
  const to = !enabled || !access?.studio || (!view && !viewsLoaded) ? undefined : view ? paths.studioView(view.metadata.name) : paths.newView({ group, resource })
  useKeyShortcut(STUDIO_KEY, () => to && navigate(to), !!to)
  if (!to) return undefined
  return (
    <DropdownMenuItem asChild>
      <Link to={to}>
        <LayoutTemplate /> {view ? "Edit in Studio" : "Create view"} <DropdownMenuShortcut>{STUDIO_KEY.toUpperCase()}</DropdownMenuShortcut>
      </Link>
    </DropdownMenuItem>
  )
}
