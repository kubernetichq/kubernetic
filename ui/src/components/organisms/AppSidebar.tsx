import { Compass, Laptop, Plus, Search } from "lucide-react"
import { useEffect, type CSSProperties } from "react"
import { useLocation } from "react-router"
import { useCan } from "@/api/hooks"
import { useClusters } from "@/api/idpHooks"
import { DEFAULT_CLUSTER, HUB_CLUSTER, IDP_GROUP, LOCAL_MODE, LOCAL_STORE } from "@/api/idp"
import { useProfileState } from "@/app/profile"
import { Kbd } from "@/components/atoms/Kbd"
import { StatusDot } from "@/components/atoms/StatusBadge"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import {
  Sidebar, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton,
  SidebarMenuItem, SidebarRail, useSidebar,
} from "@/components/ui/sidebar"
import { modKey } from "@/lib/platform"
import { intentOf } from "@/lib/status"
import { paths } from "@/lib/routing"
import { ProfileSwitcher } from "./ProfileSwitcher"
import { NavItem, SidebarNav } from "./SidebarNav"
import { UpdateNotice } from "./UpdateNotice"
import { UserMenu } from "./UserMenu"

/**
 * Navigation is data: the user's active Profile (the default one when none
 * is for them) lays out sections of the Page CRs their AccessPolicies
 * make visible, which the user arranges for themselves (`SidebarNav`).
 */
export function AppSidebar({
  onSearch,
  onShortcuts,
  onAbout,
  onWhatsNew,
}: {
  onSearch?: () => void
  onShortcuts?: () => void
  onAbout?: () => void
  onWhatsNew?: () => void
}) {
  const { active, isPending: loadingProfiles } = useProfileState()
  const { clusters } = useClusters()
  // On a phone the sidebar is a sheet over the screen: going anywhere puts it away.
  const { setOpenMobile } = useSidebar()
  const { pathname } = useLocation()
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile])
  // Only a Profile that asks for it lists the clusters. With no Profile at all nothing says, and they stay.
  const explore = !loadingProfiles && (active ? active.spec.explore === true : true)
  // Not before an install, when the hub's Cluster is the IDP's stand-in and there is nowhere to save one.
  // Nor run locally, where every kubeconfig context is a cluster already.
  const canRegister = useCan("create", { cluster: HUB_CLUSTER, group: IDP_GROUP, resource: "clusters", namespaced: false }) && !clusters.some((c) => c.$builtIn === "original") && !LOCAL_MODE
  return (
    // The sidebar is the background's colour, as what is behind the card beside it: `--sidebar` is the card's (`AppShell`).
    // Hidden, it leaves the screen whole: the top bar (or the desktop app's window bar) has its button then.
    <Sidebar collapsible="offcanvas" style={{ "--sidebar": "var(--background)" } as CSSProperties}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <ProfileSwitcher />
          </SidebarMenuItem>
          {onSearch && (
            <SidebarMenuItem>
              <SidebarMenuButton onClick={onSearch} tooltip={{ children: "Search", shortcut: modKey("K") }} className="text-muted-foreground">
                <Search />
                <span>Search</span>
                <Kbd className="ml-auto px-1.5">{modKey("K")}</Kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarHeader>
      <SidebarNav>
        {explore && (
          // Clusters aren't the user's to arrange: a right click there is the browser's, as on any link.
          <SidebarGroup onContextMenu={(e) => e.stopPropagation()}>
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
      </SidebarNav>
      <SidebarFooter>
        <SidebarMenu>
          <UpdateNotice />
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
            <UserMenu onShortcuts={onShortcuts} onAbout={onAbout} onWhatsNew={onWhatsNew} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
