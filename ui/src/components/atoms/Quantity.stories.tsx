import type { Meta, StoryObj } from "@storybook/react-vite"
import { Quantity } from "./Quantity"

const meta = { title: "Atoms/Quantity", component: Quantity, args: { value: "16373764Ki", unit: "bytes" } } satisfies Meta<typeof Quantity>
export default meta
type Story = StoryObj<typeof meta>

/** A node's memory as the kubelet reports it; hover for the exact value and a copy button. */
export const Memory: Story = {}
export const Gibibytes: Story = { args: { value: "58.9Gi" } }
export const Bytes: Story = { args: { value: "536870912" } }
export const Millicores: Story = { args: { value: "7860m", unit: "cpu" } }
export const Nanocores: Story = { args: { value: "231456789n", unit: "cpu" } }
/** Not a quantity: shown as it is, without a tooltip. */
export const NotAQuantity: Story = { args: { value: "unlimited" } }
