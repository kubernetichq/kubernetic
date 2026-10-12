import { useLocation } from "react-router"
import { useVisiblePages } from "@/api/idpHooks"
import { EXPLORER, FAVORITES, favoriteOf, isLink } from "@/lib/favorites"
import { navSections } from "@/lib/profile"
import { addFavorite, hidePage } from "@/lib/sidebarLayout"
import { useProfileState } from "./profile"

/**
 * The star of the screen on show: whether it is in the sidebar's Favorites,
 * and how to put it there or take it off. `title` and `icon` are what its
 * entry says. Undefined where there is no star: the sidebar has the screen
 * already in another section (or among Explore's clusters), is locked or has
 * no Profile to arrange, or the screen isn't one to come back to.
 * It is the viewer's own, kept with the rest of their sidebar
 * (`lib/sidebarLayout`): per browser, by user and Profile.
 */
export function useFavorite(title: string | undefined, icon: string | undefined) {
  const { pathname, search } = useLocation()
  const { pages } = useVisiblePages()
  const { active, layout, arrange, locked } = useProfileState()
  const entry = favoriteOf(pathname, search)
  if (!active || locked || !entry || !title) return undefined
  if (entry === EXPLORER && active.spec.explore === true) return undefined
  if (!isLink(entry) && !pages.some((p) => p.metadata.name === entry)) return undefined
  const section = navSections(active, pages, layout, true).find((s) => s.items.some((it) => it.page === entry))?.title
  if (section !== undefined && section !== FAVORITES) return undefined
  const starred = section === FAVORITES
  return {
    starred,
    toggle: () => arrange(starred ? hidePage(active, layout, entry, FAVORITES) : addFavorite(active, layout, entry, isLink(entry) ? { title, icon } : undefined)),
  }
}
