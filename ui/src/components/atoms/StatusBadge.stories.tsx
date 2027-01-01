import type { Meta, StoryObj } from "@storybook/react-vite"
import { StatusBadge } from "./StatusBadge"

const meta = {
  title: "Atoms/StatusBadge",
  component: StatusBadge,
  args: { value: "Running" },
} satisfies Meta<typeof StatusBadge>
export default meta
type Story = StoryObj<typeof meta>

export const Good: Story = {}
export const Warning: Story = { args: { value: "Pending" } }
export const Critical: Story = { args: { value: "CrashLoopBackOff" } }
export const Neutral: Story = { args: { value: "ClusterIP" } }
export const Empty: Story = { args: { value: undefined } }
export const Overridden: Story = { args: { value: "Warning", intents: { Warning: "warning" } } }
/** Why, on hover. */
export const WithReason: Story = { args: { value: "CrashLoopBackOff", why: "worker: back-off 5m0s restarting failed container" } }

/** Every status word the fleet produces, with the intent it maps to. */
export const Vocabulary: Story = {
  render: () => (
    <div className="flex max-w-xl flex-wrap gap-2">
      {["Running", "Ready", "Healthy", "Synced", "Bound", "Available", "Active", "Pending", "Progressing", "ContainerCreating", "OutOfSync", "Unknown", "Terminating", "CrashLoopBackOff", "ImagePullBackOff", "Degraded", "NotReady", "Unreachable", "Failed", "True", "False"].map((v) => (
        <StatusBadge key={v} value={v} />
      ))}
    </div>
  ),
}
