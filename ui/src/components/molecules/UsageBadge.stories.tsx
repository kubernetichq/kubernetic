import type { Meta, StoryObj } from "@storybook/react-vite"
import { UsageBadge } from "./UsageSummary"

const Mi = 2 ** 20

const meta = {
  title: "Molecules/UsageBadge",
  component: UsageBadge,
  args: {
    cpu: { used: 0.184, requested: 0.75, limit: 1.5 },
    memory: { used: 612 * Mi, requested: 768 * Mi, limit: 768 * Mi },
    rows: [
      { key: "a", name: "checkout-api-7d9f8c6b5-2xkqp", cpu: 0.061, memory: 204 * Mi },
      { key: "b", name: "checkout-api-7d9f8c6b5-8hzvn", cpu: 0.072, memory: 198 * Mi },
      { key: "c", name: "checkout-api-7d9f8c6b5-qw4rt", cpu: 0.051, memory: 210 * Mi },
    ],
  },
} satisfies Meta<typeof UsageBadge>
export default meta
type Story = StoryObj<typeof meta>

/** A Deployment's three pods, beside its name: hover for the tiles and a row each. */
export const Workload: Story = {}
/** No requests or limits set: the figures alone, no meters. */
export const Unbounded: Story = { args: { cpu: { used: 0.02 }, memory: { used: 48 * Mi }, rows: [] } }
/** No metrics-server (or nothing running): nothing at all. */
export const NoMetricsServer: Story = { args: { note: "No metrics-server on this cluster", rows: [] } }
