import { Compass, Plus, Search } from "lucide-react"
import { useEffect, useMemo, type ReactNode } from "react"
import { NavLink, useLocation, useMatch } from "react-router"
import { useCan } from "@/api/hooks"
import { useClusters, useVisiblePages } from "@/api/idpHooks"
import { HUB_CLUSTER, IDP_GROUP } from "@/api/idp"
import { useProfileState } from "@/app/profile"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Kbd } from "@/components/atoms/Kbd"
import { StatusDot } from "@/components/atoms/StatusBadge"
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuBadge,
  SidebarMenuButton, SidebarMenuItem, SidebarMenuSkeleton, SidebarRail, useSidebar,
} from "@/components/ui/sidebar"
import { navSections } from "@/lib/profile"
import { intentOf } from "@/lib/status"
import { paths } from "@/lib/routing"
import { ProfileSwitcher } from "./ProfileSwitcher"
import { UserMenu } from "./UserMenu"

/**
 * Hovered, an entry says what its Page is for (its description); collapsed to
 * icons, its name first.
 */
function NavItem({ to, tooltip, description, children }: { to: string; tooltip: string; description?: string; children: ReactNode }) {
  const active = !!useMatch({ path: decodeURIComponent(to), end: false })
  const { state, isMobile } = useSidebar()
  const collapsed = state === "collapsed"
  return (
    <SidebarMenuButton
      asChild
      isActive={active}
      tooltip={{
        hidden: isMobile || !(collapsed || description),
        children: (
          <span className="flex flex-col gap-0.5">
            {collapsed && <span className="font-medium">{tooltip}</span>}
            {description && <span className={collapsed ? "text-muted-foreground" : undefined}>{description}</span>}
          </span>
        ),
      }}
    >
      <NavLink to={to}>{children}</NavLink>
    </SidebarMenuButton>
  )
}

/**
 * Navigation is data: the user's active Profile (the default one when none
 * is for them) lays out sections of the Page CRs their AccessPolicies
 * make visible.
 */
export function AppSidebar({ onSearch }: { onSearch?: () => void }) {
  const { pages, isPending, loadingAccess } = useVisiblePages()
  const { active, isPending: loadingProfiles } = useProfileState()
  const { clusters } = useClusters()
  const sections = useMemo(() => navSections(active, pages), [active, pages])
  // On a phone the sidebar is a sheet over the screen: going anywhere puts it away.
  const { setOpenMobile } = useSidebar()
  const { pathname } = useLocation()
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile])
  const explore = !loadingProfiles && active?.spec.explore !== false
  // Not before an install, when the hub's Cluster is the IDP's stand-in and there is nowhere to save one.
  const canRegister = useCan("create", { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "clusters", namespaced: false }) && !clusters.some((c) => c.$builtIn === "original")
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <ProfileSwitcher />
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
        {isPending || loadingAccess || loadingProfiles ? (
          <SidebarGroup>
            {Array.from({ length: 6 }).map((_, i) => (
              <SidebarMenuSkeleton key={i} showIcon />
            ))}
          </SidebarGroup>
        ) : (
          sections.map((section) => (
            <SidebarGroup key={section.title}>
              <SidebarGroupLabel>{section.title}</SidebarGroupLabel>
              <SidebarMenu>
                {section.items.map((it) => (
                  <SidebarMenuItem key={it.page}>
                    <NavItem to={paths.page(it.page)} tooltip={it.title} description={it.description}>
                      <DynamicIcon name={it.icon} />
                      <span>{it.title}</span>
                    </NavItem>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))
        )}
        {explore && (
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
              {canRegister && (
                <SidebarMenuItem>
                  <NavItem to={paths.newCluster()} tooltip="Add cluster">
                    <Plus />
                    <span className="text-muted-foreground">Add cluster</span>
                  </NavItem>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroup>
        )}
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
