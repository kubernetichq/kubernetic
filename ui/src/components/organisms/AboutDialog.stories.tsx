import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { AboutDialog } from "./AboutDialog"

/**
 * About Kubernetic: its version and license, and the open-source licenses the
 * binary carries, each package folded to its license files. The user menu's
 * "About Kubernetic" opens it, as does the desktop app's menu on macOS.
 */
const meta = {
  title: "Organisms/AboutDialog",
  component: AboutDialog,
  args: { open: true, onOpenChange: () => {} },
} satisfies Meta<typeof AboutDialog>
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
          About Kubernetic
        </Button>
        <AboutDialog open={open} onOpenChange={setOpen} />
      </>
    )
  },
}
