import type { Meta, StoryObj } from "@storybook/react-vite"
import { CopyButton } from "./CopyButton"

const meta = { title: "Atoms/CopyButton", component: CopyButton, args: { text: "gke-prod-eu-default-pool-8f3k2x9q-lm4p" } } satisfies Meta<typeof CopyButton>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
/** Click it: a check replaces the icon for a moment, then it reverts. */
export const ClickToCopy: Story = { args: { text: "10.12.4.19" } }
