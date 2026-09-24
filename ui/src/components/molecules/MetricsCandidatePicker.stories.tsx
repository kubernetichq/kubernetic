import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import type { MetricsCandidate } from "@/api/types"
import { MetricsCandidatePicker } from "./MetricsCandidatePicker"

const prometheus: MetricsCandidate = { kind: "prometheus", reachable: true, version: "3.5.0", service: { namespace: "monitoring", name: "prometheus-k8s", port: "web", scheme: "http" } }
const thanos: MetricsCandidate = { kind: "thanos", reachable: true, version: "0.39.2", service: { namespace: "monitoring", name: "thanos-query", port: "http", scheme: "http" } }
const locked: MetricsCandidate = {
  kind: "prometheus",
  reachable: false,
  message: "you may not reach it through the API server: that takes get on services/proxy in team-search",
  service: { namespace: "team-search", name: "prometheus", port: "https", scheme: "https" },
}

const meta = {
  title: "Molecules/MetricsCandidatePicker",
  component: MetricsCandidatePicker,
  args: { candidates: [prometheus], value: "monitoring/prometheus-k8s:web", onChange: () => {} },
  decorators: [(S) => <div className="w-[34rem]"><S /></div>],
  render: (args) => {
    const [value, setValue] = useState(args.value)
    return <MetricsCandidatePicker {...args} value={value} onChange={setValue} />
  },
} satisfies Meta<typeof MetricsCandidatePicker>
export default meta
type Story = StoryObj<typeof meta>

export const One: Story = {}
/** A querier comes first: it may front several Prometheuses. */
export const Several: Story = { args: { candidates: [thanos, prometheus, locked], value: "monitoring/thanos-query:http" } }
/** One the user can't reach is offered, saying why. */
export const Unreachable: Story = { args: { candidates: [locked], value: "" } }
export const NoneFound: Story = { args: { candidates: [], value: "" } }
export const Disabled: Story = { args: { candidates: [thanos, prometheus], disabled: true } }
