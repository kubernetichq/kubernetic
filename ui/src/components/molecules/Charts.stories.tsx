import type { Meta, StoryObj } from "@storybook/react-vite"
import { BarList } from "./BarList"
import { StackedBar } from "./StackedBar"

const meta = { title: "Molecules/Charts", decorators: [(S) => <div className="max-w-md"><S /></div>] } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const BarListByStatus: Story = {
  render: () => (
    <BarList
      colorMode="intent"
      data={[
        { label: "Running", value: 212, intent: "good" },
        { label: "Pending", value: 3, intent: "warning" },
        { label: "CrashLoopBackOff", value: 1, intent: "critical" },
        { label: "ImagePullBackOff", value: 1, intent: "critical" },
        { label: "ContainerCreating", value: 2, intent: "warning" },
      ]}
    />
  ),
}
export const BarListSingleSeries: Story = {
  render: () => <BarList data={[{ label: "prod-eu-west-1", value: 6 }, { label: "prod-us-east-1", value: 5 }, { label: "staging-eu-west-1", value: 3 }, { label: "mgmt-eu-west", value: 3 }, { label: "dev-kind", value: 1 }]} />,
}
export const StackedByStatus: Story = {
  render: () => <StackedBar colorMode="intent" data={[{ label: "Healthy", value: 17, intent: "good" }, { label: "Progressing", value: 2, intent: "warning" }, { label: "Degraded", value: 1, intent: "critical" }, { label: "Unknown", value: 2, intent: "neutral" }]} />,
}
export const StackedCategories: Story = {
  render: () => <StackedBar data={[{ label: "standard-rwo", value: 34 }, { label: "gp3", value: 11 }, { label: "standard", value: 1 }]} />,
}
export const StackedOverflowFoldsToOther: Story = {
  render: () => <StackedBar data={"abcdefghijk".split("").map((c, i) => ({ label: `reason-${c}`, value: 12 - i }))} />,
}
export const Empty: Story = { render: () => <StackedBar data={[]} /> }
