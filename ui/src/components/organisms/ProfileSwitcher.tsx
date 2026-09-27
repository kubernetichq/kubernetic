import { ChevronsUpDown, Pencil, Settings2 } from "lucide-react"
import type { ReactNode } from "react"
import { Link, NavLink } from "react-router"
import { IDP_TYPES, useManageProfilesLink } from "@/api/idpHooks"
import { useProfileState } from "@/app/profile"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { paths } from "@/lib/routing"

function Brand({ subtitle, trailing }: { subtitle?: ReactNode; trailing?: ReactNode }) {
  return (
    <>
      <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
          <path d="M12 2 20.5 7v10L12 22 3.5 17V7z" />
          <path d="M9 8v8M9 12l5-4M10.5 11l4 5" />
        </svg>
      </div>
      <div className="grid flex-1 text-left text-sm leading-tight">
        <span className="truncate font-semibold">Kubernetic Portal</span>
        {subtitle && <div className="truncate text-xs text-muted-foreground">{subtitle}</div>}
      </div>
      {trailing}
    </>
  )
}

/**
 * The top of the sidebar: the product and the active Profile. It opens a menu
 * to switch Profiles when there is more than one, and to manage them for
 * users allowed to; otherwise it links home.
 */
export function ProfileSwitcher() {
  const { profiles, active, select, isPending } = useProfileState()
  const manage = useManageProfilesLink()
  const { isMobile } = useSidebar()
  // Nothing stands in for the Profile while it loads, and no Profile means no subtitle.
  const subtitle = isPending ? <Skeleton className="mt-1 h-3 w-20" /> : active?.spec.displayName
  if (profiles.length < 2 && !manage) {
    return (
      <SidebarMenuButton size="lg" asChild>
        <NavLink to={paths.home()}>
          <Brand subtitle={subtitle} />
        </NavLink>
      </SidebarMenuButton>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" tooltip={active ? `Profile: ${active.spec.displayName}` : "Profiles"} className="data-[state=open]:bg-sidebar-accent">
          <Brand subtitle={subtitle} trailing={<ChevronsUpDown className="ml-auto size-4" />} />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={isMobile ? "bottom" : "right"}
        align="start"
        sideOffset={4}
        className="w-72"
        // The open menu makes the page inert, so the second click of a double-click lands on
        // the page, not the trigger, and selects the nearest text. It only closes the menu.
        onPointerDownOutside={(e) => e.detail.originalEvent.preventDefault()}
      >
        {profiles.length > 0 && <DropdownMenuLabel className="text-xs text-muted-foreground">Profiles</DropdownMenuLabel>}
        <DropdownMenuRadioGroup value={active?.metadata.name} onValueChange={select}>
          {profiles.map((p) => (
            <DropdownMenuRadioItem key={p.metadata.name} value={p.metadata.name} className="items-start gap-2 py-1.5">
              <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border">
                <DynamicIcon name={p.spec.icon ?? "layout-dashboard"} className="size-3.5" />
              </div>
              <div className="grid min-w-0">
                <span className="truncate">{p.spec.displayName}</span>
                {p.spec.description && <span className="text-xs text-muted-foreground">{p.spec.description}</span>}
              </div>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {manage && (
          <>
            {profiles.length > 0 && <DropdownMenuSeparator />}
            {active && (
              <DropdownMenuItem asChild>
                <Link to={paths.object({ ...IDP_TYPES.profiles, name: active.metadata.name })}>
                  <Pencil /> Edit “{active.spec.displayName}”
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link to={manage}>
                <Settings2 /> Manage profiles
              </Link>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
