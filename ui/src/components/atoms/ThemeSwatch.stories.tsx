import type { Meta, StoryObj } from "@storybook/react-vite"
import { THEME_PRESETS } from "@/api/idp"
import { ThemeSwatch } from "./ThemeSwatch"

const meta = { title: "Atoms/ThemeSwatch", component: ThemeSwatch, args: { spec: { displayName: "Kubernetic", preset: "indigo" } } } satisfies Meta<typeof ThemeSwatch>
export default meta
type Story = StoryObj<typeof meta>

export const Preset: Story = {}
export const CustomColors: Story = { args: { spec: { displayName: "Acme", preset: "violet", light: { primary: "#c2185b" }, dark: { primary: "#f06292" } } } }
export const CustomSurfaces: Story = {
  args: { spec: { displayName: "Midnight", preset: "blue", dark: { background: "oklch(0.12 0 0)", card: "oklch(0.16 0 0)" } } },
}
export const Unset: Story = { args: { spec: undefined } }

/** Every built-in preset, with its name. */
export const AllPresets: Story = {
  render: () => (
    <div className="flex flex-wrap gap-4">
      {THEME_PRESETS.map((p) => (
        <span key={p} className="flex items-center gap-2 text-sm">
          <ThemeSwatch spec={{ displayName: p, preset: p }} className="size-6" /> {p}
        </span>
      ))}
    </div>
  ),
}
