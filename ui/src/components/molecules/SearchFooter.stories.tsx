import type { Meta, StoryObj } from "@storybook/react-vite"
import { SearchFooter } from "./SearchFooter"

const meta = { title: "Molecules/SearchFooter", component: SearchFooter, args: { onOther: () => {} } } satisfies Meta<typeof SearchFooter>
export default meta
type Story = StoryObj<typeof meta>

/** Under ⌘K. */
export const ToObjects: Story = { args: { other: "Search objects", letter: "/" } }
/** Under ⌘/. */
export const ToPages: Story = { args: { other: "Search pages", letter: "K" } }
