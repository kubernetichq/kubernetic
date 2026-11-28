import type { Meta, StoryObj } from "@storybook/react-vite"
import { Boxes, Copy, GalleryVerticalEnd, Layers, Layers2, SquareStack } from "lucide-react"
import { KuberneticMark } from "./KuberneticMark"

const meta = {
  title: "Atoms/KuberneticMark",
  component: KuberneticMark,
  args: { size: 96 },
  argTypes: {
    size: { control: { type: "range", min: 16, max: 256, step: 8 } },
    dot: { control: { type: "number", min: 1, max: 12 } },
  },
} satisfies Meta<typeof KuberneticMark>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

/** From favicon to splash size. */
export const Sizes: Story = {
  render: () => (
    <div className="flex items-end gap-6">
      {[16, 24, 32, 48, 64, 128].map((s) => (
        <div key={s} className="flex flex-col items-center gap-2">
          <KuberneticMark size={s} />
          <span className="text-xs text-muted-foreground">{s}px</span>
        </div>
      ))}
    </div>
  ),
}

const STOCK = [
  { name: "Layers", Icon: Layers },
  { name: "Layers2", Icon: Layers2 },
  { name: "SquareStack", Icon: SquareStack },
  { name: "Copy", Icon: Copy },
  { name: "GalleryVerticalEnd", Icon: GalleryVerticalEnd },
  { name: "Boxes", Icon: Boxes },
]

/** The mark at sidebar size beside the stock stack icons the sidebar also uses. */
export const BesideStockIcons: Story = {
  render: () => (
    <div className="flex flex-wrap items-end gap-8">
      <div className="flex flex-col items-center gap-2">
        <KuberneticMark size={24} />
        <span className="text-xs text-muted-foreground">Kubernetic</span>
      </div>
      {STOCK.map(({ name, Icon }) => (
        <div key={name} className="flex flex-col items-center gap-2">
          <Icon className="size-6" />
          <span className="text-xs text-muted-foreground">{name}</span>
        </div>
      ))}
    </div>
  ),
}

/** Ways to seat the mark in the sidebar header: bare, or in the primary-colored tile. */
export const HeaderOptions: Story = {
  render: () => (
    <div className="flex flex-wrap gap-6">
      <div className="flex w-56 items-center gap-2 rounded-md bg-sidebar p-2 text-sidebar-foreground">
        <KuberneticMark size={32} />
        <span className="text-sm font-semibold">Kubernetic</span>
      </div>
      <div className="flex w-56 items-center gap-2 rounded-md bg-sidebar p-2 text-sidebar-foreground">
        <div className="flex size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
          <KuberneticMark size={24} />
        </div>
        <span className="text-sm font-semibold">Kubernetic</span>
      </div>
    </div>
  ),
}
