import type { Meta, StoryObj } from "@storybook/react-vite"
import { CountAge } from "./CountAge"

const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

const meta = { title: "Atoms/CountAge", component: CountAge, args: { text: "14 (2m ago)", printedAt: ago(0) } } satisfies Meta<typeof CountAge>
export default meta
type Story = StoryObj<typeof meta>

export const Recent: Story = {}
/** Printed three hours ago: counted on from then. */
export const CountedOn: Story = { args: { printedAt: ago(3 * 3_600_000) } }
export const LongAgo: Story = { args: { text: "3 (4d5h ago)" } }
export const None: Story = { args: { text: "0", printedAt: undefined } }
/** When it was printed isn't known: as printed. */
export const Unanchored: Story = { args: { printedAt: undefined } }
