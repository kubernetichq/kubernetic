import type { Meta, StoryObj } from "@storybook/react-vite"
import { CapacityCard } from "./CapacityCard"

const GiB = 2 ** 30

/** A small node: pods request 3.28 GiB, but the node uses 4.04 GiB (the system's own share, pods past their requests). */
const meta = {
  title: "Molecules/CapacityCard",
  component: CapacityCard,
  args: {
    label: "Memory · gke-dev-default-pool-7c1e",
    icon: "memory-stick",
    unit: "bytes",
    total: 5.88 * GiB,
    requested: { value: 3.28 * GiB },
    limits: { value: 4.5 * GiB, unset: 3 },
    used: { value: 4.04 * GiB },
  },
  decorators: [(S) => <div className="w-[34rem] max-w-full"><S /></div>],
} satisfies Meta<typeof CapacityCard>
export default meta
type Story = StoryObj<typeof meta>

export const Memory: Story = {}
export const Cpu: Story = {
  args: { label: "CPU · all nodes", icon: "cpu", unit: "cpu", total: 62.6, requested: { value: 41.35 }, limits: { value: 58.2, unset: 0 }, used: { value: 17.9 } },
}
/** No container sets a CPU limit: "Not set", and no tick on the bar. */
export const NoLimitsSet: Story = { args: { ...Cpu.args, limits: { value: 0, unset: 42 } } }
/** Past 80% used the fill warns; past 95% it is critical. */
export const NearlyFull: Story = { args: { used: { value: 5.7 * GiB } } }
/** Limits past the total: the tick sits at the end, red, and the legend says by how much. */
export const LimitsOvercommitted: Story = { args: { limits: { value: 9.1 * GiB, unset: 0 } } }
/** Requests past what the nodes allocate: "Over by" replaces "Available". */
export const RequestsOvercommitted: Story = { args: { requested: { value: 6.4 * GiB } } }
/** Only some pods count (a namespace, label selector or filter): their requests, limits and own usage; nothing shown as available. */
export const Narrowed: Story = {
  args: { label: "Memory · namespace payments", requested: { value: 1.25 * GiB }, limits: { value: 1.5 * GiB, unset: 0 }, used: { value: 0.98 * GiB }, narrowed: true },
}
/** No metrics-server: used is unknown, the rest still shows. */
export const NoMetrics: Story = { args: { used: { note: "Not served: no metrics-server on dev-local" } } }
/** A user who can read nodes but not every pod. */
export const NoAccessToPods: Story = { args: { requested: { note: "No access to pods" }, limits: { note: "No access to pods" } } }
/** Only used, e.g. a widget without requested or limits. */
export const UsedOnly: Story = { args: { requested: undefined, limits: undefined } }
export const Loading: Story = { args: { loading: true } }
export const Error: Story = { args: { error: "No access to nodes" } }
export const PartlyUnreachable: Story = { args: { hint: "1 cluster unreachable" } }
