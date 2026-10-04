import { Fragment, type ReactNode } from "react"
import { Link, useNavigate } from "react-router"
import { useNavTitle } from "@/app/navHistory"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { useEscape } from "@/lib/useKeyShortcut"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"

export interface Crumb {
  label: string
  to?: string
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
  description?: ReactNode
  icon?: string
  crumbs?: Crumb[]
  actions?: ReactNode
  /** Off where leaving would lose what was typed (a form). */
  escapeToParent?: boolean
}) {
  // Names this screen in the back/forward menus and the browser tab.
  useNavTitle(typeof title === "string" ? title : crumbs?.at(-1)?.label, icon)
  // Esc goes up: to the nearest crumb before this screen's own that leads somewhere.
  const navigate = useNavigate()
  const parent = crumbs?.slice(0, -1).findLast((c) => c.to)?.to
  useEscape(() => parent && navigate(parent), escapeToParent && !!parent)
  return (
    <header className="flex flex-col gap-2">
      {crumbs && crumbs.length > 0 && (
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
      )}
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
