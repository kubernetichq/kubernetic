import type { Meta, StoryObj } from "@storybook/react-vite"
import { FileCode, LayoutTemplate } from "lucide-react"
import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu"
import { SplitButton } from "./SplitButton"

const meta = {
  title: "Molecules/SplitButton",
  component: SplitButton,
  args: {
    menuLabel: "More page actions",
    tooltip: { children: "Edit this page's widgets and layout", shortcut: "E" },
    children: (
      <button type="button">
        <LayoutTemplate /> Edit in Studio
      </button>
    ),
    menu: (
      <DropdownMenuItem>
        <FileCode /> View resource
        <DropdownMenuShortcut>R</DropdownMenuShortcut>
      </DropdownMenuItem>
    ),
  },
} satisfies Meta<typeof SplitButton>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Ghost: Story = { args: { variant: "ghost" } }
export const WithoutTooltip: Story = { args: { tooltip: undefined } }
