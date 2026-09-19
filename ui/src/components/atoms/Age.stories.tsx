import type { Meta, StoryObj } from "@storybook/react-vite"
import { Age } from "./Age"

const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

const meta = { title: "Atoms/Age", component: Age, args: { timestamp: ago(42_000) } } satisfies Meta<typeof Age>
export default meta
type Story = StoryObj<typeof meta>

export const Seconds: Story = {}
export const Minutes: Story = { args: { timestamp: ago(17 * 60_000) } }
export const Hours: Story = { args: { timestamp: ago(3.5 * 3_600_000) } }
export const Days: Story = { args: { timestamp: ago(12 * 86_400_000) } }
export const Future: Story = { args: { timestamp: new Date(Date.now() + 4 * 86_400_000).toISOString() } }
export const Missing: Story = { args: { timestamp: undefined } }
