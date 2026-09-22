import { Compass, Search } from "lucide-react"
import type { ReactNode } from "react"
import { NavLink, useMatch } from "react-router"
import { useClusters, useVisiblePages } from "@/api/idpHooks"
import { HUB_CLUSTER } from "@/api/idp"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Kbd } from "@/components/atoms/Kbd"
import { StatusDot } from "@/components/atoms/StatusBadge"
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge,
  SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton, SidebarRail,
} from "@/components/ui/sidebar"
import { intentOf } from "@/lib/status"
import { paths } from "@/lib/routing"
import { UserMenu } from "./UserMenu"

function NavItem({ to, tooltip, children }: { to: string; tooltip: string; children: ReactNode }) {
  const active = !!useMatch({ path: decodeURIComponent(to), end: false })
  return (
    <SidebarMenuButton asChild isActive={active} tooltip={tooltip}>
      <NavLink to={to}>{children}</NavLink>
    </SidebarMenuButton>
  )
}

/**
 * Navigation is data: every entry is a Page CR the user's AccessPolicies make
 * visible, grouped by `spec.navigation.section`.
 */
export function AppSidebar({ onSearch }: { onSearch?: () => void }) {
  const { pages, isPending, loadingAccess } = useVisiblePages()
  const { clusters } = useClusters()
  const sections = new Map<string, typeof pages>()
  for (const p of pages) {
    if (p.spec.navigation?.hidden || !p.spec.navigation) continue
    const s = p.spec.navigation.section
    sections.set(s, [...(sections.get(s) ?? []), p])
  }
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <NavLink to={paths.home()}>
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                    <path d="M12 2 20.5 7v10L12 22 3.5 17V7z" />
                    <path d="M9 8v8M9 12l5-4M10.5 11l4 5" />
                  </svg>
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">Kubernetic IDP</span>
                  <span className="truncate text-xs text-muted-foreground">acme · {clusters.length || "…"} clusters</span>
                </div>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {onSearch && (
            <SidebarMenuItem>
              <SidebarMenuButton onClick={onSearch} tooltip={{ children: "Search", shortcut: "⌘K" }} className="text-muted-foreground">
                <Search />
                <span>Search</span>
                <Kbd className="ml-auto px-1.5">⌘K</Kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarHeader>
      {/* Collapsed to icons, the nav still scrolls when it outgrows the viewport. */}
      <SidebarContent className="group-data-[collapsible=icon]:overflow-auto">
        {isPending || loadingAccess ? (
          <SidebarGroup>
            {Array.from({ length: 6 }).map((_, i) => (
              <SidebarMenuSkeleton key={i} showIcon />
            ))}
          </SidebarGroup>
        ) : (
          [...sections].map(([section, items]) => (
            <SidebarGroup key={section}>
              <SidebarGroupLabel>{section}</SidebarGroupLabel>
              <SidebarMenu>
                {items.map((p) => (
                  <SidebarMenuItem key={p.metadata.name}>
                    <NavItem to={paths.page(p.metadata.name)} tooltip={p.spec.title}>
                      <DynamicIcon name={p.spec.icon} />
                      <span>{p.spec.title}</span>
                    </NavItem>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))
        )}
        <SidebarGroup>
          <SidebarGroupLabel>Explore</SidebarGroupLabel>
          <SidebarMenu>
            {clusters.map((c) => (
              <SidebarMenuItem key={c.metadata.name}>
                <NavItem to={paths.explore(c.metadata.name)} tooltip={c.metadata.name}>
                  <Compass />
                  <span className="font-mono text-xs">{c.metadata.name}</span>
                </NavItem>
                <SidebarMenuBadge>
                  <StatusDot intent={intentOf(c.status?.phase)} />
                </SidebarMenuBadge>
              </SidebarMenuItem>
            ))}
            {!clusters.length && (
              <SidebarMenuItem>
                <NavItem to={paths.explore(HUB_CLUSTER)} tooltip={HUB_CLUSTER}>
                  <Compass /> <span>{HUB_CLUSTER}</span>
                </NavItem>
              </SidebarMenuItem>
            )}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <UserMenu />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
