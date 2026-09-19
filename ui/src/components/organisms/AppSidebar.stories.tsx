import type { Meta, StoryObj } from "@storybook/react-vite"
import { AppShell } from "@/components/templates/AppShell"

/** The sidebar is generated from Page CRs filtered by the persona's AccessPolicies. */
const meta = {
  title: "Templates/AppShell",
  component: AppShell,
  parameters: { layout: "fullscreen" },
  args: { children: <div className="h-96 rounded-xl border border-dashed" /> },
} satisfies Meta<typeof AppShell>
export default meta
type Story = StoryObj<typeof meta>

export const AsPlatformAdmin: Story = { parameters: { persona: "alex" } }
export const AsPaymentsDeveloper: Story = { parameters: { persona: "sam" } }
export const AsOnCall: Story = { parameters: { persona: "jordan" } }
export const Loading: Story = { parameters: { fakeBackend: { latency: Infinity } } }
