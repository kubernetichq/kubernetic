import type { Meta, StoryObj } from "@storybook/react-vite"
import { RatioBoxes } from "./RatioBoxes"

const meta = { title: "Atoms/RatioBoxes", component: RatioBoxes, args: { ready: 3, want: 3, intent: "good" } } satisfies Meta<typeof RatioBoxes>
export default meta
type Story = StoryObj<typeof meta>

export const AllReady: Story = {}
export const SomeReady: Story = { args: { ready: 2, intent: "warning" } }
export const NoneReady: Story = { args: { ready: 0, intent: "critical" } }
/** A pod that failed: its status is one container's, and how the other ended isn't known. */
export const OneFailed: Story = { args: { ready: 0, want: 2, intent: "critical", intentOfOne: true } }
/** A completed pod: nothing is wrong. */
export const Finished: Story = { args: { ready: 0, want: 1, intent: "info" } }
/** Up to ten are a box each. */
export const Six: Story = { args: { ready: 6, want: 6 } }
/** Over ten, a bar. */
export const Many: Story = { args: { ready: 48, want: 50, intent: "warning" } }
export const ScaledDown: Story = { args: { ready: 0, want: 0, intent: "neutral" } }
/** More ready than wanted, while a rollout goes on. */
export const Surge: Story = { args: { ready: 4, want: 3 } }
