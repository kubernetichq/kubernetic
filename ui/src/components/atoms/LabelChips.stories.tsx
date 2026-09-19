import type { Meta, StoryObj } from "@storybook/react-vite"
import { LabelChips } from "./LabelChips"

const meta = {
  title: "Atoms/LabelChips",
  component: LabelChips,
  args: { labels: { app: "payments-api", team: "team-payments" } },
} satisfies Meta<typeof LabelChips>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Overflow: Story = {
  args: {
    labels: { app: "payments-api", "app.kubernetes.io/name": "payments-api", "app.kubernetes.io/part-of": "payments", "app.kubernetes.io/component": "api", team: "team-payments" },
  },
}
export const Empty: Story = { args: { labels: {} } }
