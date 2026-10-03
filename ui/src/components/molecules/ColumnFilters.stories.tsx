import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { ColumnFilterChips, ColumnFilterMenu, PageFilterChips, type ColumnFilterSpec } from "./ColumnFilters"

const FILTERS: ColumnFilterSpec[] = [
  { id: "visibility", label: "Visibility", options: [{ value: "private", count: 22 }, { value: "public", count: 4 }], selected: [] },
  { id: "archived", label: "Archived", options: [{ value: "false", count: 21 }, { value: "true", count: 5 }], selected: [] },
  {
    id: "language",
    label: "Language",
    options: [
      { value: "Go", count: 12 },
      { value: "HCL", count: 2 },
      { value: "TypeScript", count: 7 },
      { value: "YAML", count: 4 },
      { value: "", count: 1 },
    ],
    selected: [],
  },
]

const pick = (picks: Record<string, string[]>) => FILTERS.map((f) => ({ ...f, selected: picks[f.id] ?? [] }))

const meta = {
  title: "Molecules/ColumnFilters",
  component: ColumnFilterMenu,
  args: { filters: FILTERS, changed: false, onChange: () => {}, onReset: () => {} },
  // The picks are the story's own state, so ticking, removing and resetting work.
  render: function Render(args) {
    const [filters, setFilters] = useState(args.filters)
    const [page, setPage] = useState(args.page ?? [])
    const clearPage = (id: string) => setPage((ps) => ps.filter((p) => p.id !== id))
    const change = (id: string, selected: string[]) => setFilters((fs) => fs.map((f) => (f.id === id ? { ...f, selected } : f)))
    return (
      <div className="flex flex-wrap items-center gap-2">
        <PageFilterChips filters={page} onClear={clearPage} />
        <ColumnFilterChips filters={filters} onChange={change} />
        <ColumnFilterMenu page={page} onClearPage={clearPage} filters={filters} changed={filters.some((f, i) => f.selected.join() !== args.filters[i].selected.join())} onChange={change} onReset={() => setFilters(args.filters)} />
      </div>
    )
  },
} satisfies Meta<typeof ColumnFilterMenu>
export default meta
type Story = StoryObj<typeof meta>

/** Nothing picked: every row passes. Each column opens its values, under a box to find one in; "None" is the rows without one. */
export const Default: Story = {}
/** What is picked shows as a chip per column, its values together, each with an × that takes it off. The button gets a dot once they differ from what the story starts with. */
export const Selected: Story = { args: { filters: pick({ language: ["Go", "TypeScript"], visibility: ["public"] }) } }
/** A filter the table starts with (a column's `filterDefault`): no dot, as nothing differs; taking it off is a change "Reset to default" undoes. */
export const StartsFiltered: Story = { args: { filters: pick({ archived: ["false"] }) } }
/** A column with many values is filtered like any other: the box on top of its list finds one. */
export const ManyValues: Story = {
  args: {
    filters: [...FILTERS, { id: "name", label: "Name", options: Array.from({ length: 140 }, (_, i) => ({ value: `service-${String(i + 1).padStart(3, "0")}`, count: 1 })), selected: [] }],
  },
}
/** Labels and annotations are filtered like a column, with none to show: each value is a `key=value` the rows hold, or a key alone where its value is too long to tick. */
export const LabelsAndAnnotations: Story = {
  args: {
    filters: [
      ...FILTERS,
      {
        id: "$labels",
        label: "Labels",
        options: [{ value: "app.kubernetes.io/name=checkout", count: 3 }, { value: "app.kubernetes.io/name=payments", count: 2 }, { value: "tier=backend", count: 4 }, { value: "tier=frontend", count: 1 }],
        selected: ["tier=backend"],
      },
      { id: "$annotations", label: "Annotations", options: [{ value: "kubectl.kubernetes.io/last-applied-configuration", count: 5 }, { value: "owner=team-payments", count: 2 }], selected: [] },
    ],
  },
}
/** A stat or chart clicked elsewhere on the page narrows the table too: it shows as a chip like the columns', and in the menu under "From this page". */
export const WithPageFilters: Story = { args: { filters: pick({ language: ["Go"] }), page: [{ id: "out-of-sync", label: "Out of sync" }] } }
