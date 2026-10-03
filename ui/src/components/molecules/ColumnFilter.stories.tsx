import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { ColumnFilter } from "./ColumnFilter"

const LANGUAGES = [
  { value: "Go", count: 12 },
  { value: "HCL", count: 2 },
  { value: "MDX", count: 1 },
  { value: "TypeScript", count: 7 },
  { value: "YAML", count: 4 },
  { value: "", count: 3 },
]

const meta = {
  title: "Molecules/ColumnFilter",
  component: ColumnFilter,
  args: { label: "Language", options: LANGUAGES, selected: [], onChange: () => {} },
  // The picks are the story's own state, so ticking and clearing work.
  render: function Render(args) {
    const [selected, setSelected] = useState(args.selected)
    return <ColumnFilter {...args} selected={selected} onChange={setSelected} />
  },
} satisfies Meta<typeof ColumnFilter>
export default meta
type Story = StoryObj<typeof meta>

/** Nothing picked: every row passes. "None" is the rows without a value. */
export const Default: Story = {}
/** The button names what is picked. */
export const Selected: Story = { args: { selected: ["Go", "TypeScript"] } }
/** Past two, it counts them. */
export const ManySelected: Story = { args: { selected: ["Go", "TypeScript", "YAML"] } }
/** A boolean column is a choice between `true` and `false`. */
export const TrueOrFalse: Story = { args: { label: "Archived", options: [{ value: "false", count: 21 }, { value: "true", count: 5 }] } }
/** A long list gets a box to find a value in. */
export const ManyOptions: Story = { args: { label: "Node", options: Array.from({ length: 14 }, (_, i) => ({ value: `ip-10-0-${i}-12.eu-west-1.compute.internal`, count: 30 - i })) } }
