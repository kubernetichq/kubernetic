import type { Meta, StoryObj } from "@storybook/react-vite"
import { UsageSummary } from "./UsageSummary"

const Mi = 2 ** 20

const meta = {
  title: "Molecules/UsageSummary",
  component: UsageSummary,
  args: {
    cpu: { used: 0.184, requested: 0.75, limit: 1.5 },
    memory: { used: 612 * Mi, requested: 768 * Mi, limit: 768 * Mi },
    rows: [
      { key: "a", name: "checkout-api-7d9f8c6b5-2xkqp", cpu: 0.061, memory: 204 * Mi },
      { key: "b", name: "checkout-api-7d9f8c6b5-8hzvn", cpu: 0.072, memory: 198 * Mi },
      { key: "c", name: "checkout-api-7d9f8c6b5-qw4rt", cpu: 0.051, memory: 210 * Mi },
    ],
  },
  decorators: [(S) => <div className="w-[40rem]"><S /></div>],
} satisfies Meta<typeof UsageSummary>
export default meta
type Story = StoryObj<typeof meta>

/** A Deployment's three pods: memory near its limit. */
export const Workload: Story = {}
const wave = (base: number, amp: number) => Array.from({ length: 61 }, (_, i) => (i > 3 ? base + amp * Math.sin(i / 6) + amp * 0.4 * Math.sin(i * 1.7) : undefined))
/** With the last hour from Prometheus behind each figure; the first minutes are a gap (before the pods started). */
export const WithHistory: Story = {
  args: {
    cpu: { used: 0.184, requested: 0.75, limit: 1.5, history: wave(0.17, 0.06), historyStep: 60 },
    memory: { used: 612 * Mi, requested: 768 * Mi, limit: 768 * Mi, history: wave(590 * Mi, 40 * Mi), historyStep: 60 },
  },
}
/** One pod's containers. */
export const Containers: Story = {
  args: {
    rowLabel: "Container",
    rows: [
      { key: "app", name: "app", cpu: 0.061, memory: 180 * Mi },
      { key: "istio-proxy", name: "istio-proxy", cpu: 0.012, memory: 24 * Mi },
    ],
  },
}
/** No requests or limits set: nothing to compare against. */
export const Unbounded: Story = { args: { cpu: { used: 0.02 }, memory: { used: 48 * Mi }, rows: [] } }
export const NoMetricsServer: Story = { args: { note: "No metrics-server on this cluster", rows: [] } }
export const NotRunning: Story = { args: { note: "None of its pods is running, so none reports usage.", rows: [] } }
export const Loading: Story = { args: { loading: true } }
