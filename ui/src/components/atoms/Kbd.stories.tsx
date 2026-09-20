import type { Meta, StoryObj } from "@storybook/react-vite"
import { Kbd } from "./Kbd"

const meta = {
  title: "Atoms/Kbd",
  component: Kbd,
  args: { children: "⌘K" },
} satisfies Meta<typeof Kbd>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Arrow: Story = { args: { children: "↑" } }
export const Word: Story = { args: { children: "Esc" } }
export const Several: Story = {
  render: () => (
    <div className="flex items-center gap-1">
      <Kbd>↑</Kbd>
      <Kbd>↓</Kbd>
      <Kbd>Enter</Kbd>
      <Kbd>Esc</Kbd>
    </div>
  ),
}
