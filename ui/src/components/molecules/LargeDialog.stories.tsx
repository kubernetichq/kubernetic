import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { YamlEditor } from "./YamlEditor"
import { LargeDialog } from "./LargeDialog"

const meta = {
  title: "Molecules/LargeDialog",
  component: LargeDialog,
  args: {
    title: "Edit payments-api",
    open: true,
    onOpenChange: () => {},
    children: <YamlEditor value={"apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: payments-api\n"} onChange={() => {}} height="360px" />,
  },
  render: function Render(args) {
    const [open, setOpen] = useState(args.open)
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open</Button>
        <LargeDialog {...args} open={open} onOpenChange={setOpen} />
      </>
    )
  },
} satisfies Meta<typeof LargeDialog>
export default meta
type Story = StoryObj<typeof meta>

/** The full-screen toggle and close button; Escape closes it. */
export const Default: Story = {}
export const WithDescription: Story = { args: { description: "Changes apply immediately; there is no draft." } }
