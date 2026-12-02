import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ShortcutsDialog } from "./ShortcutsDialog"

/** The keyboard's shortcuts, by where they work: ? opens it anywhere, and so does the user menu's "Keyboard shortcuts". */
const meta = {
  title: "Organisms/ShortcutsDialog",
  component: ShortcutsDialog,
  args: { open: true, onOpenChange: () => {} },
} satisfies Meta<typeof ShortcutsDialog>
export default meta
type Story = StoryObj<typeof meta>

export const Open: Story = {}

export const FromAButton: Story = {
  args: { open: false },
  render: function FromAButton() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <Button variant="outline" onClick={() => setOpen(true)}>
          Keyboard shortcuts
        </Button>
        <ShortcutsDialog open={open} onOpenChange={setOpen} />
      </>
    )
  },
}
