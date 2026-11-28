import type { Meta, StoryObj } from "@storybook/react-vite"
import { AppShell } from "@/components/templates/AppShell"
import { setSidebarLayout, setSidebarLocked } from "@/lib/sidebarLayout"

/**
 * The sidebar is laid out by the persona's active Profile, listing the Page CRs
 * their AccessPolicies make visible. A persona who matches more than one Profile
 * (alex: Platform and Developer) switches between them at the top of the
 * sidebar; the pick is remembered per browser.
 * Each arranges their own: an entry is dragged within its section or to another,
 * a section by its title, and a right click hides an entry, adds a Page the
 * sidebar leaves out, adds, renames or removes a section, resets, and (for those
 * allowed to) opens the Profile's form.
 */
const meta = {
  title: "Templates/AppShell",
  component: AppShell,
  parameters: { layout: "fullscreen" },
  args: { children: <div className="h-96 rounded-xl border border-dashed" /> },
} satisfies Meta<typeof AppShell>
export default meta
type Story = StoryObj<typeof meta>

export const AsPlatformAdmin: Story = { parameters: { persona: "alex", profile: "platform" } }
/** Collapsed to icons with "[": the brand mark sits inside its button's ring. */
export const Collapsed: Story = {
  parameters: { persona: "alex", profile: "platform" },
  play: async () => {
    // Shortcuts wait while a field has the focus, and the sidebar's search takes it on load.
    await new Promise((r) => setTimeout(r, 100))
    ;(document.activeElement as HTMLElement | null)?.blur()
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "[" }))
  },
}
/**
 * Alex's own arrangement of Platform: Events moved to Delivery, Kyverno hidden,
 * Workloads (which the Profile leaves out) added, Security emptied, which
 * stays to drag a Page back into, a section of their own (Mine) put first, and
 * Portal removed. "Reset" in the right-click menu undoes it.
 */
export const Customized: Story = {
  parameters: { persona: "alex", profile: "platform" },
  beforeEach: () => {
    setSidebarLayout("alex", "platform", {
      sections: {
        Overview: ["home", "workloads", "monitoring"],
        Delivery: ["events", "argocd", "flux", "github"],
        Infrastructure: ["nodes", "storage", "gateway", "crossplane", "cnpg", "certificates", "external-secrets"],
        Security: [],
        Mine: ["studio"],
      },
      hidden: ["kyverno", "access", "profiles", "self-service"],
      added: ["Mine"],
      removed: ["Portal"],
      order: ["Mine", "Overview", "Delivery", "Infrastructure", "Security"],
    })
    return () => setSidebarLayout("alex", "platform", undefined)
  },
}
/**
 * Starred from the top bar, beside a screen's title: Deployments' list and
 * the `apps` group, of whichever cluster the scope names, and Workloads, a
 * Page the Profile leaves out. Each is dragged to another section like any
 * entry; with the last one gone, so is Favorites.
 */
export const Favorites: Story = {
  parameters: { persona: "alex", profile: "platform" },
  beforeEach: () => {
    setSidebarLayout("alex", "platform", {
      sections: { Favorites: ["/r/:cluster/apps/v1/deployments", "/explore/:cluster/apps", "workloads"] },
      hidden: [],
      added: ["Favorites"],
      order: ["Favorites", "Overview", "Delivery", "Infrastructure", "Security", "Portal"],
      links: {
        "/r/:cluster/apps/v1/deployments": { title: "Deployment", icon: "compass" },
        "/explore/:cluster/apps": { title: "apps", icon: "compass" },
      },
    })
    return () => setSidebarLayout("alex", "platform", undefined)
  },
}
/** Locked from the right-click menu's last entry: nothing is dragged (trying says why) and the menu only opens, edits the Profile, and unlocks. */
export const Locked: Story = {
  parameters: { persona: "alex", profile: "platform" },
  beforeEach: () => {
    setSidebarLocked("alex", true)
    return () => setSidebarLocked("alex", false)
  },
}
/** The baseline Profile: sam's Payments pages are still reachable by URL and ⌘K, just not listed. */
export const DeveloperProfile: Story = { parameters: { persona: "sam", profile: "developer" } }
/** No profile is for QA, so Morgan falls back to the default (Developer), trimmed to the pages QA's AccessPolicy shows. */
export const DefaultProfile: Story = { parameters: { persona: "morgan" } }
/** No cluster runs Argo CD or Kyverno: their Pages `require` those types, so they drop out of the sidebar and ⌘K. */
export const WithoutArgoCDAndKyverno: Story = { parameters: { persona: "alex", profile: "platform", fakeBackend: { uninstalled: ["argoproj.io", "kyverno.io"] } } }
export const Loading: Story = { parameters: { fakeBackend: { latency: Infinity } } }
