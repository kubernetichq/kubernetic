import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { StatCard } from "./StatCard"

const meta = { title: "Molecules/StatCard", component: StatCard, args: { label: "Pods running", value: 212, total: 219, icon: "box" }, decorators: [(S) => <div className="w-64"><S /></div>] } satisfies Meta<typeof StatCard>
export default meta
type Story = StoryObj<typeof meta>

export const WithTotal: Story = {}
export const AllHealthy: Story = { args: { label: "Clusters ready", value: 5, total: 5, icon: "globe" } }
/** `meter` graded by percentage: 60% of clusters ready falls under the 80% warning bar. */
export const MeterGraded: Story = {
  args: { label: "Clusters ready", value: 3, total: 5, icon: "globe", meter: [{ atLeast: 100, intent: "good" }, { atLeast: 80, intent: "warning" }, { atLeast: 0, intent: "critical" }] },
}
/** A fixed `meter` intent, e.g. for a ratio that is neither good nor bad. */
export const MeterNeutral: Story = { args: { label: "Pods on spot nodes", value: 84, total: 219, icon: "box", meter: "info" } }
export const Count: Story = { args: { label: "Applications", value: 23, total: undefined, icon: "git-branch" } }
export const Critical: Story = { args: { label: "Pods failing", value: 4, total: undefined, intent: "critical", icon: "triangle-alert" } }
export const ZeroIsGood: Story = { args: { label: "Degraded", value: 0, total: undefined, icon: "heart-crack" } }
export const Loading: Story = { args: { loading: true } }
export const Error: Story = { args: { error: "Forbidden" } }
/** Clickable: toggles a filter. */
export const Clickable: Story = {
  args: { label: "Degraded", value: 2, total: undefined, intent: "critical", icon: "heart-crack" },
  render: (args) => {
    const [on, setOn] = useState(false)
    return <StatCard {...args} selected={on} onClick={() => setOn(!on)} />
  },
}
export const Selected: Story = { args: { label: "Degraded", value: 2, total: undefined, intent: "critical", icon: "heart-crack", selected: true, onClick: () => {} } }
