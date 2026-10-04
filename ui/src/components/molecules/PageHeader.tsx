import { Fragment, useLayoutEffect, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Link, useNavigate } from "react-router"
import { useNavTitle } from "@/app/navHistory"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { themeRoot } from "@/lib/frame"
import { useEscape } from "@/lib/useKeyShortcut"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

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
  escapeToParent = true,
}: {
  title?: ReactNode
  /** In the top bar, what hovering the title says. */
  description?: ReactNode
  icon?: string
  crumbs?: Crumb[]
  actions?: ReactNode
  /** Off where leaving would lose what was typed (a form). */
  escapeToParent?: boolean
}) {
  // Names this screen in the back/forward history and the browser tab.
  useNavTitle(typeof title === "string" ? title : crumbs?.at(-1)?.label, icon)
  // Esc goes up: to the nearest crumb before this screen's own that leads somewhere.
  const navigate = useNavigate()
  const parent = crumbs?.slice(0, -1).findLast((c) => c.to)?.to
  useEscape(() => parent && navigate(parent), escapeToParent && !!parent)
  const bar = useTopBar()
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
              {description ? (
                <Tooltip>
                  <TooltipTrigger asChild>{heading}</TooltipTrigger>
                  <TooltipContent side="bottom" align="start" sideOffset={4}>
                    <span>{description}</span>
                  </TooltipContent>
                </Tooltip>
              ) : (
                heading
              )}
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
          <h1 className="truncate text-xl leading-9 font-semibold tracking-tight">{title}</h1>
          {description && <p className="-mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex min-h-9 shrink-0 items-center gap-2">{actions}</div>}
      </div>}
    </header>
  )
}
