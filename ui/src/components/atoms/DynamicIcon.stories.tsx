import type { Meta, StoryObj } from "@storybook/react-vite"
import { DynamicIcon, ICON_NAMES } from "./DynamicIcon"

const meta = {
  title: "Atoms/DynamicIcon",
  component: DynamicIcon,
  args: { name: "layout-dashboard" },
  argTypes: { name: { control: "select", options: ICON_NAMES } },
} satisfies Meta<typeof DynamicIcon>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const Unknown: Story = { args: { name: "does-not-exist" } }

/** The icons a Page, ResourceView or ResourceForm can reference by name. */
export const Catalog: Story = {
  render: () => (
    <div className="grid grid-cols-6 gap-3">
      {ICON_NAMES.map((n) => (
        <div key={n} className="flex flex-col items-center gap-1 rounded-md border p-3">
          <DynamicIcon name={n} className="size-5" />
          <span className="font-mono text-[10px] text-muted-foreground">{n}</span>
        </div>
      ))}
    </div>
  ),
}
