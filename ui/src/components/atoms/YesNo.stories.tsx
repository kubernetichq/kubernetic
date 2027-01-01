import type { Meta, StoryObj } from "@storybook/react-vite"
import { YesNo } from "./YesNo"

const meta = { title: "Atoms/YesNo", component: YesNo, args: { value: true } } satisfies Meta<typeof YesNo>
export default meta
type Story = StoryObj<typeof meta>

export const Yes: Story = {}
export const No: Story = { args: { value: false } }
/** As the API server prints a CronJob's Suspend. */
export const Printed: Story = { args: { value: "True" } }
export const Missing: Story = { args: { value: undefined } }
