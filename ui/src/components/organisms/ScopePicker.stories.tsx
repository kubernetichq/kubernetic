import type { Meta, StoryObj } from "@storybook/react-vite"
import { ScopePicker } from "./ScopePicker"

/**
 * The top bar's cluster and namespace; C and N open them. Alone, no screen
 * declares a use for them, so both are grayed out and don't open: see Templates/AppShell and
 * Pages for them in context.
 */
const meta = {
  title: "Organisms/ScopePicker",
  component: ScopePicker,
} satisfies Meta<typeof ScopePicker>
export default meta
type Story = StoryObj<typeof meta>

export const AllClusters: Story = {}
export const OneClusterAndNamespace: Story = { parameters: { scope: { cluster: "prod-eu-west-1", namespace: "payments" } } }
export const Loading: Story = { parameters: { fakeBackend: { latency: Infinity } } }
