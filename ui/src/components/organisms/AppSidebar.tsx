import { Compass, Laptop, Plus, Search } from "lucide-react"
import { useEffect, useMemo, type ReactNode } from "react"
import { NavLink, useLocation, useMatch } from "react-router"
import { useCan } from "@/api/hooks"
import { useClusters, useVisiblePages } from "@/api/idpHooks"
import { DEFAULT_CLUSTER, HUB_CLUSTER, IDP_GROUP, LOCAL_MODE, LOCAL_STORE } from "@/api/idp"
import { useProfileState } from "@/app/profile"
import { DynamicIcon } from "@/components/atoms/DynamicIcon"
import { Kbd } from "@/components/atoms/Kbd"
import { StatusDot } from "@/components/atoms/StatusBadge"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu,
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
  // Nor run locally, where every kubeconfig context is a cluster already.
  const canRegister = useCan("create", { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "clusters", namespaced: false }) && !clusters.some((c) => c.$builtIn === "original") && !LOCAL_MODE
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
                    <TruncatedText text={c.metadata.name} className="max-w-none min-w-0 flex-1 font-mono text-xs" />
                    {/* In the row, not over it: a long name is cut short before the dot. */}
                    <StatusDot intent={intentOf(c.status?.phase)} className="mr-0.5" />
                  </NavItem>
                </SidebarMenuItem>
              ))}
              {!clusters.length && (
                <SidebarMenuItem>
                  <NavItem to={paths.explore(DEFAULT_CLUSTER)} tooltip={DEFAULT_CLUSTER}>
                    <Compass /> <span>{DEFAULT_CLUSTER}</span>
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
          {LOCAL_MODE && (
            <SidebarMenuItem>
              {/* Which of the two ways the portal runs: said only where it isn't the shared one. */}
              <SidebarMenuButton
                asChild
                className="text-muted-foreground hover:bg-transparent hover:text-muted-foreground active:bg-transparent"
                tooltip={{
                  hidden: false,
                  children: (
                    <span className="flex max-w-64 flex-col gap-0.5">
                      <span className="font-medium">Running locally</span>
                      <span className="text-muted-foreground">
                        Clusters are your kubeconfig's contexts, reached as you. The portal's own objects are files in <span className="font-mono">{LOCAL_STORE}</span>: nothing
                        is installed on a cluster, and there is no hub.
                      </span>
                    </span>
                  ),
                }}
              >
                <div tabIndex={0}>
                  <Laptop />
                  <span className="text-xs">Local</span>
                  <span className="ml-auto truncate font-mono text-[11px]">{LOCAL_STORE.replace(/^\/(Users|home)\/[^/]+/, "~")}</span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarMenuItem>
            <UserMenu />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
