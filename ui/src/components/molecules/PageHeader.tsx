import { Ellipsis, Star } from "lucide-react"
import { Fragment, useLayoutEffect, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Link } from "react-router"
import { useFavorite } from "@/app/favorites"
import { useGoUp, useNavTitle } from "@/app/navHistory"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { portalContainer, themeRoot } from "@/lib/frame"
import { useEscape } from "@/lib/useKeyShortcut"
import { cn } from "@/lib/utils"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TableCount, type RowCount } from "./tableCount"

export interface Crumb {
  label: string
  to?: string
}

interface TopBar {
  title: HTMLElement
  actions: HTMLElement
}

/**
 * `AppShell`'s top bar, where the title and the actions render: its two slots.
 * Null outside the shell (a story of a page alone), where they stay in the
 * page; undefined until looked for, before the first paint.
 */
function useTopBar() {
  const [bar, setBar] = useState<TopBar | null>()
  useLayoutEffect(() => {
    const title = themeRoot().querySelector<HTMLElement>('[data-slot="top-bar-title"]')
    const actions = themeRoot().querySelector<HTMLElement>('[data-slot="top-bar-actions"]')
    setBar(title && actions ? { title, actions } : null)
  }, [])
  return bar
}

export function PageHeader({
  title,
  description,
  icon,
  crumbs,
  actions,
  menu,
  favorite,
  escapeToParent = true,
  count,
}: {
  title?: ReactNode
  /** In the top bar, what hovering the title says. */
  description?: ReactNode
  icon?: string
  crumbs?: Crumb[]
  actions?: ReactNode
  /**
   * What the "…" beside the title opens (after the star): the screen's own actions, as menu items, so the
   * bar's right side stays lean. None, no button.
   */
  menu?: ReactNode
  /** What the screen's entry in the sidebar says once starred, where its title wouldn't do (it names a cluster, which the entry leaves out). */
  favorite?: string
  /** Off where leaving would lose what was typed (a form). */
  escapeToParent?: boolean
  /** How many rows the screen's table has, beside the title (`useTableCount`). */
  count?: RowCount
}) {
  // Names this screen in the back/forward history and the browser tab.
  useNavTitle(typeof title === "string" ? title : crumbs?.at(-1)?.label, icon)
  // Esc goes up: back to the crumb it was opened from (scrolled where it was), else to the nearest one before this
  // screen's own that leads somewhere.
  const goUp = useGoUp()
  const up = (crumbs?.slice(0, -1) ?? []).flatMap((c) => (c.to ? [c.to] : [])).reverse()
  useEscape(() => goUp(up), escapeToParent && up.length > 0)
  const bar = useTopBar()
  // The star beside the title puts the screen in the sidebar's Favorites; there is none for one the sidebar has elsewhere.
  const star = useFavorite(favorite ?? (typeof title === "string" ? title : crumbs?.at(-1)?.label), icon)
  const trail = crumbs && crumbs.length > 0 && (
    <Breadcrumb>
      <BreadcrumbList className="text-xs">
        {crumbs.map((c, i) => (
          <Fragment key={i}>
            {i > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem>
              {c.to ? (
                <BreadcrumbLink asChild>
                  <Link to={c.to}>{c.label}</Link>
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage>{c.label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  )
  if (bar === undefined) return null
  // In the shell the whole header is the top bar's: the trail leads to the title, which stands
  // for the last crumb (or is it, where the screen has no title), and nothing is left in the page.
  if (bar) {
    const current = title ?? crumbs?.at(-1)?.label
    const parents = crumbs?.slice(0, -1) ?? []
    const heading = <h1 className="truncate text-sm font-semibold tracking-tight">{current}</h1>
    return (
      <>
        {current &&
          createPortal(
            <>
              {icon && <DynamicIcon name={icon} className="size-4 shrink-0 text-muted-foreground" />}
              {/* One trail, spaced as its crumbs are: the title sits where a crumb in its place would,
                  so a name keeps its place from a screen to the one under it. The crumbs give way
                  before the title does; a phone has room for the title alone. */}
              <div className="flex min-w-0 items-center gap-1.5">
              {parents.length > 0 && (
                <Breadcrumb className="min-w-0 shrink-[3] overflow-hidden max-sm:hidden">
                  <BreadcrumbList className="flex-nowrap">
                    {parents.map((c, i) => (
                      <Fragment key={i}>
                        <BreadcrumbItem className="min-w-0">
                          {c.to ? (
                            <BreadcrumbLink asChild className="truncate">
                              <Link to={c.to}>{c.label}</Link>
                            </BreadcrumbLink>
                          ) : (
                            <span className="truncate">{c.label}</span>
                          )}
                        </BreadcrumbItem>
                        <BreadcrumbSeparator />
                      </Fragment>
                    ))}
                  </BreadcrumbList>
                </Breadcrumb>
              )}
              {/* The count sits on the title's baseline (smaller, mono), as in the page's own header; centred, it floats.
                  It comes after the star, so filtering, which changes it, never moves the star. */}
              <div className="flex min-w-0 items-baseline gap-1.5">
                {description ? (
                  <Tooltip>
                    <TooltipTrigger asChild>{heading}</TooltipTrigger>
                    {/* Wide enough for a CRD's key (resource.group, one long word); a longer one breaks rather than leave the box. */}
                    <TooltipContent side="bottom" align="start" sideOffset={4} className="max-w-lg">
                      <span className="min-w-0 wrap-break-word">{description}</span>
                    </TooltipContent>
                  </Tooltip>
                ) : (
                  heading
                )}
              {star && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    {/* An outline until hovered, which tints it; solid only while the screen is a favorite, hovered or not. */}
                    <button
                      type="button"
                      aria-pressed={star.starred}
                      aria-label={star.starred ? "Remove from Favorites" : "Add to Favorites"}
                      className="group/star -my-0.5 ml-0.5 shrink-0 self-center rounded-sm p-0.5 text-muted-foreground outline-none hover:text-amber-500 focus-visible:ring-2 focus-visible:ring-ring dark:hover:text-amber-400"
                      onClick={star.toggle}
                    >
                      <Star className={cn("size-3.5", star.starred ? "fill-current text-amber-500 dark:text-amber-400" : "group-hover/star:fill-amber-500/30")} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={4}>
                    {star.starred ? "Remove from Favorites" : "Add to Favorites"}
                  </TooltipContent>
                </Tooltip>
              )}
                <ScreenMenu items={menu} />
                <TableCount count={count} />
              </div>
              </div>
              {/* The tooltip is the pointer's: a screen reader gets the description after the title. */}
              {description && <p className="sr-only">{description}</p>}
            </>,
            bar.title,
          )}
        {actions && createPortal(actions, bar.actions)}
      </>
    )
  }
  return (
    <header className="flex flex-col gap-2">
      {trail}
      {/* Top-aligned, one row: the icon and the actions stay level with the title, however long
          the description or narrow the screen. The title gives way, never the actions. */}
      {title && <div className="flex items-start gap-3">
        {icon && (
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card">
            <DynamicIcon name={icon} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="flex min-w-0 items-baseline gap-2 text-xl leading-9 font-semibold tracking-tight">
            <span className="truncate">{title}</span>
            <ScreenMenu items={menu} />
            <TableCount count={count} />
          </h1>
          {description && <p className="-mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex min-h-9 shrink-0 items-center gap-2">{actions}</div>}
      </div>}
    </header>
  )
}

/** The "…" after the title's star: a quiet icon, shaded on hover as a ghost button is, opening the screen's menu under it. */
function ScreenMenu({ items }: { items: ReactNode }) {
  if (!items) return null
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="More actions"
              className="-my-0.5 shrink-0 self-center rounded-sm p-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted data-[state=open]:text-foreground dark:hover:bg-muted/50 dark:data-[state=open]:bg-muted/50"
            >
              <Ellipsis className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          More actions
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        className="min-w-48"
        // An item that opened a dialog (Create from YAML) keeps the focus there, not on the "…".
        onCloseAutoFocus={(e) => {
          if ((portalContainer() ?? document).querySelector('[role="dialog"][data-state="open"]')) e.preventDefault()
        }}
      >
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
