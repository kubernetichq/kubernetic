import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { ColumnPicker, type PickableColumn } from "./ColumnPicker"

const DEFAULTS: PickableColumn[] = [
  { id: "name", label: "Name", shown: true, locked: true },
  { id: "visibility", label: "Visibility", shown: true },
  { id: "language", label: "Language", shown: true },
  { id: "pushed", label: "Pushed", shown: true },
  { id: "defaultBranch", label: "Default branch", shown: false, optional: true },
  { id: "created", label: "Created", shown: false, optional: true },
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

/** Optional columns sit under their own heading and start off, as `kubectl get` leaves them to `-o wide`; the first column can't be turned off. */
export const Default: Story = {}
/** The dot says the columns differ from their defaults; "Reset to default" puts them back. */
export const Changed: Story = { args: { columns: DEFAULTS.map((c) => (c.id === "defaultBranch" ? { ...c, shown: true } : c)) } }
