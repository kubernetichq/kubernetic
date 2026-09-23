import type { Meta, StoryObj } from "@storybook/react-vite"
import { AppShell } from "@/components/templates/AppShell"

/**
 * The sidebar is laid out by the persona's active Profile, listing the Page CRs
 * their AccessPolicies make visible. Every persona matches two Profiles, so the
 * top of the sidebar switches between them; the pick is remembered per browser.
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
export const AsPaymentsDeveloper: Story = { parameters: { persona: "sam", profile: "payments" } }
export const AsOnCall: Story = { parameters: { persona: "jordan", profile: "on-call" } }
/** The baseline Profile: sam's Payments pages are still reachable by URL and ⌘K, just not listed. */
export const DeveloperProfile: Story = { parameters: { persona: "sam", profile: "developer" } }
/** No profile is for QA, so Morgan falls back to the default (Developer), trimmed to the pages QA's AccessPolicy shows. */
export const DefaultProfile: Story = { parameters: { persona: "morgan" } }
/** No cluster runs Argo CD or Kyverno: their Pages `require` those types, so they drop out of the sidebar and ⌘K. */
export const WithoutArgoCDAndKyverno: Story = { parameters: { persona: "alex", profile: "platform", fakeBackend: { uninstalled: ["argoproj.io", "kyverno.io"] } } }
export const Loading: Story = { parameters: { fakeBackend: { latency: Infinity } } }
