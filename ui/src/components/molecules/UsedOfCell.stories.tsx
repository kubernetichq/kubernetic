import type { Meta, StoryObj } from "@storybook/react-vite"
import { UsedOfCell } from "./UsedOfCell"

const Gi = 2 ** 30

const meta = { title: "Molecules/UsedOfCell", component: UsedOfCell, args: { used: 18.4 * Gi, total: 50 * Gi, exact: "50Gi" }, decorators: [(S) => <div className="flex w-48 justify-end"><S /></div>] } satisfies Meta<typeof UsedOfCell>
export default meta
type Story = StoryObj<typeof meta>

export const Plenty: Story = {}
/** From 75%: amber. */
export const Filling: Story = { args: { used: 40 * Gi } }
/** From 90%: red. */
export const AlmostFull: Story = { args: { used: 47.5 * Gi } }
export const Empty: Story = { args: { used: 120 * 2 ** 20, total: 10 * Gi, exact: "10Gi" } }
/** A node's CPU, of what it can allocate: the usage is what sorts. */
export const CoresUsed: Story = { args: { used: 1.83, total: 3.92, exact: "1830m", unit: "cpu", sortsBy: "used" } }
