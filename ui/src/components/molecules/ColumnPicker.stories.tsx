import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { ColumnPicker, type PickableColumn } from "./ColumnPicker"

const DEFAULTS: PickableColumn[] = [
  { id: "name", label: "Name", shown: true, locked: true },
  { id: "visibility", label: "Visibility", shown: true },
  { id: "language", label: "Language", shown: true },
  { id: "pushed", label: "Pushed", shown: true },
  { id: "defaultBranch", label: "Default branch", shown: false },
  { id: "created", label: "Created", shown: false },
]

const meta = {
  title: "Molecules/ColumnPicker",
  component: ColumnPicker,
  args: { columns: DEFAULTS, changed: false, onToggle: () => {}, onReset: () => {} },
  // The picks are the story's own state, so toggling and resetting work.
  render: function Render(args) {
    const [columns, setColumns] = useState(args.columns)
    return (
      <ColumnPicker
        columns={columns}
        changed={columns.some((c, i) => c.shown !== DEFAULTS[i].shown)}
        onToggle={(id) => setColumns((cs) => cs.map((c) => (c.id === id ? { ...c, shown: !c.shown } : c)))}
        onReset={() => setColumns(DEFAULTS)}
      />
    )
  },
} satisfies Meta<typeof ColumnPicker>
export default meta
type Story = StoryObj<typeof meta>

/** Optional columns start off, as `kubectl get` leaves them to `-o wide`; the first column can't be turned off. */
export const Default: Story = {}
/** "Add a column" opens the labels and the annotations the rows hold, by key, with the rows that have each: ticking one adds a column of its values. */
export const AddLabelsAndAnnotations: Story = {
  args: {
    add: [
      { id: "labels", label: "Labels", options: [{ value: "app.kubernetes.io/name", count: 5 }, { value: "tier", count: 4 }], selected: ["tier"] },
      { id: "annotations", label: "Annotations", options: [{ value: "deployment.kubernetes.io/revision", count: 5 }, { value: "owner", count: 2 }], selected: [] },
    ],
  },
  render: function Render(args) {
    const [add, setAdd] = useState(args.add ?? [])
    return <ColumnPicker {...args} changed={add.some((a) => a.selected.length > 0)} add={add} onAdd={(id, selected) => setAdd((as) => as.map((a) => (a.id === id ? { ...a, selected } : a)))} onReset={() => setAdd((as) => as.map((a) => ({ ...a, selected: [] })))} />
  },
}
/** The dot says the columns differ from their defaults; "Reset to default" puts them back. */
export const Changed: Story = { args: { columns: DEFAULTS.map((c) => (c.id === "defaultBranch" ? { ...c, shown: true } : c)) } }
