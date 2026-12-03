import { createContext, useContext, type ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * Inside a table's "…" (`TableMenu`): where its toolbar is too narrow for
 * them, the toolbar's menus (filters, grouping, columns) are its submenus.
 */
export const InTableMenu = createContext(false)

/**
 * A menu of a table's toolbar: its outline icon button, or, inside the
 * table's "…" (`InTableMenu`), a submenu of the same items. Lit (`active`)
 * while it does something, with a dot while that differs from the default.
 */
export function ToolbarMenu({
  icon: Icon,
  label,
  ariaLabel,
  changed,
  active,
  contentClassName,
  children,
}: {
  icon: LucideIcon
  /** The tooltip, and the submenu's name. */
  label: string
  ariaLabel: string
  changed?: boolean
  active?: boolean
  contentClassName?: string
  children: ReactNode
}) {
  if (useContext(InTableMenu)) {
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger aria-label={ariaLabel}>
          <Icon className={cn(active && "text-primary")} />
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {changed && <span className="size-2 shrink-0 rounded-full bg-primary" />}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className={contentClassName}>{children}</DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  }
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" className={cn("relative", active && "text-primary")} aria-label={ariaLabel}>
              <Icon />
              {changed && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className={contentClassName}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
