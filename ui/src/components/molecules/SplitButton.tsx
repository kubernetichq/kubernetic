import { ChevronDown } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * One main action with its lesser siblings behind a chevron. `children` becomes
 * the main button (as its child, so a `<Link>` works), `tooltip` its tooltip (a
 * label, or `TooltipContent` props such as `{ children, shortcut }`), and `menu`
 * the `DropdownMenuItem`s; `menuClassName` styles their container, e.g. to scroll a long list.
 */
export function SplitButton({
  children,
  tooltip,
  menu,
  menuLabel = "More actions",
  menuClassName,
  variant = "outline",
  className,
}: {
  children: ReactNode
  tooltip?: string | React.ComponentProps<typeof TooltipContent>
  menu: ReactNode
  menuLabel?: string
  menuClassName?: string
  variant?: React.ComponentProps<typeof Button>["variant"]
  className?: string
}) {
  const main = (
    <Button size="sm" variant={variant} className="rounded-r-none" asChild>
      {children}
    </Button>
  )
  return (
    <div data-slot="split-button" className={cn("flex items-center", className)}>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{main}</TooltipTrigger>
          <TooltipContent {...(typeof tooltip === "string" ? { children: tooltip } : tooltip)} />
        </Tooltip>
      ) : (
        main
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant={variant} aria-label={menuLabel} className="rounded-l-none border-l-0">
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className={cn("min-w-48", menuClassName)}>
          {menu}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
