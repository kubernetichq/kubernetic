import type { Meta, StoryObj } from "@storybook/react-vite"
import { BuiltInBadge } from "./BuiltInBadge"

const meta = {
  title: "Atoms/BuiltInBadge",
  component: BuiltInBadge,
} satisfies Meta<typeof BuiltInBadge>

export default meta
type Story = StoryObj<typeof meta>

/** Served by the IDP: the one it ships with. */
export const Original: Story = { args: { obj: { $builtIn: "original" } } }

/** A copy on the hub replaces the built-in. */
export const Customized: Story = { args: { obj: { $builtIn: "customized" } } }
