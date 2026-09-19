import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { DynamicIcon } from "./DynamicIcon"

export function EmptyState({
  icon = "search",
  title,
  description,
  action,
  className,
}: {
  icon?: string
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 px-6 py-10 text-center", className)}>
      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <DynamicIcon name={icon} className="size-5" />
      </div>
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  )
}
