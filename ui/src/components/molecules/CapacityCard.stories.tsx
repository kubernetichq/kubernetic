import type { Meta, StoryObj } from "@storybook/react-vite"
import { CapacityCard } from "./CapacityCard"

const GiB = 2 ** 30

const meta = {
  title: "Molecules/CapacityCard",
  component: CapacityCard,
  args: { label: "CPU requested", icon: "cpu", unit: "cpu", used: 41.35, total: 62.6, usedLabel: "Requested" },
  decorators: [(S) => <div className="w-72"><S /></div>],
} satisfies Meta<typeof CapacityCard>
export default meta
type Story = StoryObj<typeof meta>

export const CpuRequested: Story = {}
export const MemoryUsed: Story = { args: { label: "Memory used", icon: "memory-stick", unit: "bytes", used: 171.4 * GiB, total: 235.5 * GiB, usedLabel: undefined } }
/** Past 80% the meter warns; past 95% it is critical. */
export const NearlyFull: Story = { args: { used: 58.9 } }
/** Requests can add up past what the nodes can allocate. */
export const Overcommitted: Story = { args: { used: 70.2 } }
export const Loading: Story = { args: { loading: true } }
export const Error: Story = { args: { error: "No access" } }
export const PartlyUnreachable: Story = { args: { hint: "1 cluster unreachable" } }
