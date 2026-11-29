// A screen starred from the top bar is an entry of the viewer's sidebar, in
// its Favorites section until they drag it elsewhere (`lib/sidebarLayout`). A
// Page is one by its name, as every entry is; any other screen by its path,
// without the cluster and namespace it was looked at through: those are the
// scope's, picked in the top bar, not the favorite's.

import { DEFAULT_CLUSTER } from "@/api/idp"

/** The section a starred screen goes to. Empty, it isn't shown. */
export const FAVORITES = "Favorites"

/** A screen that isn't a Page, as the sidebar keeps it. */
export interface FavoriteLink {
  title: string
  icon?: string
}

/** Stands for the cluster in a favorite's path: an explorer is of whichever the scope names. */
const ANY_CLUSTER = ":cluster"

/** A cluster's explorer, whichever the cluster: what the sidebar's Explore section lists already. */
export const EXPLORER = `/explore/${ANY_CLUSTER}`

/** Whether a sidebar entry is a screen by its path rather than a Page by its name (which never has a slash). */
export const isLink = (entry: string) => entry.startsWith("/")

/** A type's list starred when its path named the cluster (`/r/:cluster/…`), as it is starred now. */
export const currentLink = (entry: string) => (entry.startsWith(`/r/${ANY_CLUSTER}/`) ? `/r/${entry.slice(`/r/${ANY_CLUSTER}/`.length)}` : entry)

/**
 * What the screen at `pathname` is as a sidebar entry: a Page's name, else its
 * path, the cluster left out of an explorer's and the namespace of it and a
 * list's (whose cluster is a parameter too). An object is where it is, so its path stays whole. Undefined for
 * a screen that isn't one to come back to.
 */
export function favoriteOf(pathname: string, search = ""): string | undefined {
  const parts = pathname.split("/").filter(Boolean)
  const [root, ...rest] = parts
  const path = `/${parts.join("/")}`
  const anyCluster = `/${[root, ANY_CLUSTER, ...rest.slice(1)].join("/")}`
  try {
    if (root === "p" && rest.length === 1) return decodeURIComponent(rest[0])
  } catch {
    return undefined
  }
  if (root === "p" && rest.length === 2) return path
  // An object drilled into from a Page's table: its cluster and namespace say which.
  if (root === "p" && rest.length === 3) return path + search
  // A type's list names no cluster in its path: its parameters, the scope's, are left out.
  if (root === "r" && rest.length === 3) return path
  if (root === "r" && rest.length === 6) return path
  if (root === "explore" && (rest.length === 1 || rest.length === 2)) return anyCluster
  if (root === "create" && rest.length === 1) return path
  return undefined
}

/**
 * Where a favorite that isn't a Page leads, looked at through the scope's
 * `cluster`. An explorer is of one cluster: with all of them picked, the one
 * to start from.
 */
export function favoritePath(link: string, cluster: string): string {
  const one = link.startsWith("/explore/") && cluster.includes("*") ? DEFAULT_CLUSTER : cluster
  return link.replace(`/${ANY_CLUSTER}`, `/${encodeURIComponent(one)}`)
}

/** The route pattern of the screens a favorite that isn't a Page is: whichever the cluster. */
export const favoritePattern = (link: string) => link.split("?")[0]
