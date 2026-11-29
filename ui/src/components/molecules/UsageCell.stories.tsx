import type { Meta, StoryObj } from "@storybook/react-vite"
import { UsageCell } from "./UsageCell"

const meta = { title: "Molecules/UsageCell", component: UsageCell, args: { usage: { cpu: 0.184, memory: 612 * 2 ** 20, pods: 3 }, field: "cpu" } } satisfies Meta<typeof UsageCell>
export default meta
type Story = StoryObj<typeof meta>

export const Cpu: Story = {}
export const Memory: Story = { args: { field: "memory" } }
/** Scaled to zero, or no endpoints: a dash that says so on hover. */
export const NoRunningPods: Story = { args: { usage: { cpu: 0, memory: 0, pods: 0 } } }
/** A resource whose pods only its owner references lead back to. */
export const Unknown: Story = { args: { usage: undefined } }
export const NoMetricsServer: Story = { args: { note: "No metrics-server on this cluster" } }
export const Loading: Story = { args: { loading: true } }
/** A node: hovering says its share of what it can allocate, as `kubectl top nodes`. */
export const NodeCpu: Story = { args: { usage: { cpu: 1.83, memory: 5.1 * 2 ** 30, pods: 1, of: { what: "allocatable", cpu: 3.92, memory: 13.6 * 2 ** 30 } } } }
export const NodeMemory: Story = { args: { ...NodeCpu.args, field: "memory" } }
/** A node metrics-server doesn't report: one not Ready. */
export const NodeNotReporting: Story = { args: { usage: { cpu: 0, memory: 0, pods: 0, of: { what: "allocatable", cpu: 3.92, memory: 13.6 * 2 ** 30 } } } }
/** A pod: hovering says its share of what its containers request. */
export const PodOfRequests: Story = { args: { usage: { cpu: 0.184, memory: 612 * 2 ** 20, pods: 1, of: { what: "requested", cpu: 0.25, memory: 512 * 2 ** 20 } } } }
/** Past its memory request: over 100% on hover. */
export const PodOverRequest: Story = { args: { ...PodOfRequests.args, field: "memory" } }
/** A workload: its running pods' usage; hovering says its share of what they request by its template (here 2 pods of 250m). */
export const WorkloadOfRequests: Story = { args: { usage: { cpu: 0.385, memory: 431 * 2 ** 20, pods: 2, of: { what: "requested", cpu: 0.5, memory: 512 * 2 ** 20 } } } }
/** No container requests CPU: hovering says so. */
export const PodNoRequests: Story = { args: { usage: { cpu: 0.184, memory: 612 * 2 ** 20, pods: 1, of: { what: "requested" } } } }
