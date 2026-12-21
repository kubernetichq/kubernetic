import type { Meta, StoryObj } from "@storybook/react-vite"
import type { UpdateInstall, Updates } from "@/api/types"
import { SidebarMenu, SidebarProvider } from "@/components/ui/sidebar"
import { AboutDialog } from "./AboutDialog"
import { UserMenu } from "./UserMenu"
import { UpdateNotice } from "./UpdateNotice"

const NOTES = "### Fixed\n\n- Lists of a cluster that stopped answering ask again every 5s.\n"

const portal: Updates = {
  checked: true,
  latest: { version: "5.2.0", notes: NOTES, url: "https://github.com/kubernetichq/kubernetic/releases/tag/v5.2.0" },
}

const desktopApp: Updates = {
  checked: true,
  latest: {
    ...portal.latest!,
    download: { url: "https://github.com/kubernetichq/kubernetic/releases/download/v5.2.0/Kubernetic-5.2.0.dmg", minimumOs: "macOS 11.0" },
  },
}

const selfUpdatingApp = (install?: UpdateInstall): Updates => ({ checked: true, latest: { ...desktopApp.latest!, installable: true, install } })
const managedApp: Updates = { checked: true, latest: { ...desktopApp.latest!, download: undefined, managedBy: "Homebrew" } }
const failed: UpdateInstall = { phase: "failed", percent: 0, error: "the update isn't signed by Kubernetic's developer: codesign: test-requirement: code failed to satisfy specified code requirement(s)" }

/**
 * The notice of a newer version, a line at the foot of the sidebar, once the
 * portal's daily check (`GET /api/updates`) has found one. Its text opens the
 * release notes; beside it the desktop app offers its download, and the
 * Portal edition its upgrade steps, shown only to those who may change it.
 * It never wraps: dragged narrow, the text shortens.
 * Closed, it stays closed for that version (per browser); the user menu and
 * About still say it. In the Portal edition, a user without the Studio is
 * told nothing of updates anywhere: they don't upgrade it.
 */
const meta = {
  title: "Organisms/UpdateNotice",
  component: UpdateNotice,
  decorators: [
    (Story, ctx) => {
      localStorage.removeItem("idp.update.dismissed")
      return (
        <SidebarProvider className="min-h-0">
          <div className="bg-background p-2" style={{ width: (ctx.parameters.sidebarWidth as string | undefined) ?? "16rem" }}>
            <SidebarMenu>
              <Story />
            </SidebarMenu>
          </div>
        </SidebarProvider>
      )
    },
  ],
} satisfies Meta<typeof UpdateNotice>
export default meta
type Story = StoryObj<typeof meta>

export const Portal: Story = { parameters: { fakeBackend: { updates: portal } } }

export const DesktopApp: Story = { parameters: { fakeBackend: { updates: desktopApp } } }

/** The app installs it itself, then restarts. */
export const SelfUpdatingApp: Story = { parameters: { fakeBackend: { updates: selfUpdatingApp() } } }

export const SelfUpdatingAppDownloading: Story = { parameters: { fakeBackend: { updates: selfUpdatingApp({ phase: "downloading", percent: 42 }) } } }

/** Refused (its signature, a disk that is full): the app is as it was, and it can be tried again. */
export const SelfUpdatingAppFailed: Story = { parameters: { fakeBackend: { updates: selfUpdatingApp(failed) } } }

/** Installed by a package manager: it says to update there, and offers no download. */
export const PackageManagedApp: Story = { parameters: { fakeBackend: { updates: managedApp } } }

/** The sidebar dragged to its narrowest: the text shortens, the icons stay. */
export const DesktopAppNarrow: Story = { parameters: { sidebarWidth: "11rem", fakeBackend: { updates: desktopApp } } }

/** Up to date, checks off, or a check that failed: nothing. */
export const UpToDate: Story = { parameters: { fakeBackend: { updates: { checked: true } } } }

/** A developer on a Portal (no Studio): nothing, in the sidebar, the user menu or About. */
export const PortalDeveloper: Story = { parameters: { persona: "sam", fakeBackend: { updates: portal } } }

/** The user menu has it too, its icon keeping its color when the entry is hovered. */
export const InUserMenu: Story = {
  render: () => <UserMenu onAbout={() => {}} onShortcuts={() => {}} />,
  parameters: { fakeBackend: { updates: desktopApp } },
}

/** About says it too, and that a version is the latest once a check has answered. */
export const InAbout: Story = {
  render: () => <AboutDialog open onOpenChange={() => {}} />,
  parameters: { fakeBackend: { updates: desktopApp } },
}

export const InAboutSelfUpdatingApp: Story = { ...InAbout, parameters: { fakeBackend: { updates: selfUpdatingApp() } } }

export const InAboutSelfUpdatingAppDownloading: Story = { ...InAbout, parameters: { fakeBackend: { updates: selfUpdatingApp({ phase: "downloading", percent: 42 }) } } }

export const InAboutSelfUpdatingAppFailed: Story = { ...InAbout, parameters: { fakeBackend: { updates: selfUpdatingApp(failed) } } }

export const InAboutPackageManagedApp: Story = { ...InAbout, parameters: { fakeBackend: { updates: managedApp } } }

export const InAboutUpToDate: Story = {
  render: () => <AboutDialog open onOpenChange={() => {}} />,
  parameters: { fakeBackend: { updates: { checked: true } } },
}
