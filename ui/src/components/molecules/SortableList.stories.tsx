import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { SortableItem, SortableList } from "./SortableList"

const meta = { title: "Molecules/SortableList" } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const START = ["Overview", "Workloads", "Networking", "Storage"]

/** Drag a handle, or focus it and use the arrow keys, to reorder. */
export const Default: Story = {
  render: function Render() {
    const [items, setItems] = useState(START)
    return (
      <SortableList
        ids={items}
        onMove={(from, to) =>
          setItems((prev) => {
            const next = [...prev]
            next.splice(to, 0, ...next.splice(from, 1))
            return next
          })
        }
      >
        <ul className="flex w-64 flex-col gap-1">
          {items.map((label) => (
            <SortableItem key={label} id={label} label={`Reorder ${label}`}>
              {({ handle, dragging }) => (
                <div className={`flex items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-sm ${dragging ? "shadow-md" : ""}`}>
                  {handle}
                  {label}
                </div>
              )}
            </SortableItem>
          ))}
        </ul>
      </SortableList>
    )
  },
}
export const WithADisabledItem: Story = {
  render: function Render() {
    const [items, setItems] = useState(START)
    return (
      <SortableList
        ids={items}
        onMove={(from, to) =>
          setItems((prev) => {
            const next = [...prev]
            next.splice(to, 0, ...next.splice(from, 1))
            return next
          })
        }
      >
        <ul className="flex w-64 flex-col gap-1">
          {items.map((label) => (
            <SortableItem key={label} id={label} label={`Reorder ${label}`} disabled={label === "Overview"}>
              {({ handle }) => (
                <div className="flex items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-sm">
                  {handle}
                  {label} {label === "Overview" && <span className="text-xs text-muted-foreground">(fixed first)</span>}
                </div>
              )}
            </SortableItem>
          ))}
        </ul>
      </SortableList>
    )
  },
}
