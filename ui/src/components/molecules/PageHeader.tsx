import { Fragment, type ReactNode } from "react"
import { Link } from "react-router"
import { useNavTitle } from "@/app/navHistory"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"

export interface Crumb {
  label: string
  to?: string
}

export function PageHeader({ title, description, icon, crumbs, actions }: { title?: ReactNode; description?: ReactNode; icon?: string; crumbs?: Crumb[]; actions?: ReactNode }) {
  // Names this screen in the back/forward menus and the browser tab.
  useNavTitle(typeof title === "string" ? title : crumbs?.at(-1)?.label, icon)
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
      {title && <div className="flex flex-wrap items-center gap-3">
        {icon && (
          <div className="flex size-9 items-center justify-center rounded-lg border bg-card">
            <DynamicIcon name={icon} />
          </div>
        )}
        {/* Wide enough to read before the actions give way to their own row. */}
        <div className="min-w-48 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>}
    </header>
  )
}
