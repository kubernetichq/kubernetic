import type { Meta, StoryObj } from "@storybook/react-vite"
import { KeyboardHints } from "./KeyboardHints"

const meta = {
  title: "Molecules/KeyboardHints",
  component: KeyboardHints,
  args: {
    hints: [
      { keys: ["↑", "↓"], label: "navigate" },
      { keys: ["Space"], label: "select" },
      { keys: ["Enter"], label: "go to" },
      { keys: ["A"], label: "actions" },
      { keys: ["Esc"], label: "close" },
    ],
  },
} satisfies Meta<typeof KeyboardHints>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Chord: Story = { args: { hints: [{ keys: ["Shift", "F10"], label: "row actions", chord: true }] } }
export const Single: Story = { args: { hints: [{ keys: ["Esc"], label: "clear selection" }] } }
