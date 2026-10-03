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
/** A key's options, as `metadataFilterOptions` gives them: that it exists, that it doesn't, and its values. */
const key = (name: string, rows: number, values: Record<string, number>) => [
  { group: name, value: name, label: "Exists", count: rows },
  { group: name, value: `!${name}`, label: "Does not exist", count: 5 - rows },
  ...Object.entries(values).map(([v, count]) => ({ group: name, value: `${name}=${v}`, label: v, count })),
]
const term = (v: string) => (v.startsWith("!") ? `${v.slice(1)} does not exist` : v.includes("=") ? v : `${v} exists`)

/** Labels and annotations are filtered with no column to show, by key, with the rows that have it beside it: each opens "Exists", "Does not exist" and the values the rows hold for it (none where they are too long to tick, as a manifest is). The picks of one key widen, another key narrows. */
export const LabelsAndAnnotations: Story = {
  args: {
    filters: [
      ...FILTERS,
      {
        id: "$labels",
        label: "Labels",
        options: [...key("app.kubernetes.io/name", 5, { checkout: 3, payments: 2 }), ...key("tier", 4, { backend: 3, frontend: 1 })],
        groupCounts: { "app.kubernetes.io/name": 5, tier: 4 },
        selected: ["tier=backend", "!app.kubernetes.io/name"],
        format: term,
      },
      {
        id: "$annotations",
        label: "Annotations",
        options: [...key("kubectl.kubernetes.io/last-applied-configuration", 5, {}), ...key("owner", 2, { "team-payments": 2 })],
        groupCounts: { "kubectl.kubernetes.io/last-applied-configuration": 5, owner: 2 },
        selected: [],
        format: term,
      },
    ],
  },
}
/** A stat or chart clicked elsewhere on the page narrows the table too: it shows as a chip like the columns', and in the menu under "From this page". */
export const WithPageFilters: Story = { args: { filters: pick({ language: ["Go"] }), page: [{ id: "out-of-sync", label: "Out of sync" }] } }
