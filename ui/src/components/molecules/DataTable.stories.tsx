import type { Meta, StoryObj } from "@storybook/react-vite"
import { Ellipsis } from "lucide-react"
import { useState } from "react"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { DataTable } from "./DataTable"
import { ErrorState } from "./ErrorState"

interface Row {
  name: string
  status: string
  restarts: number
}

const rows: Row[] = Array.from({ length: 27 }, (_, i) => ({
  name: `payments-api-7d9f8c6b4-${(i * 7919).toString(36).slice(0, 5)}`,
  status: i % 9 === 4 ? "CrashLoopBackOff" : i % 7 === 3 ? "Pending" : "Running",
  restarts: (i * 13) % 5,
}))

const columns = [
  { id: "name", header: "Name", cell: (r: Row) => <span className="font-medium">{r.name}</span>, sortValue: (r: Row) => r.name },
  { id: "status", header: "Status", cell: (r: Row) => <StatusBadge value={r.status} />, sortValue: (r: Row) => r.status },
  { id: "restarts", header: "Restarts", description: "How many times its first container has restarted since the pod started.", align: "right" as const, cell: (r: Row) => r.restarts, sortValue: (r: Row) => r.restarts },
]

const meta = {
  title: "Molecules/DataTable",
  component: DataTable<Row>,
  args: { rows, columns, getRowId: (r: Row) => r.name, searchText: (r: Row) => r.name },
} satisfies Meta<typeof DataTable<Row>>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
/** Grouped by status, as Notion groups rows: each header says how many it holds, and clicking it folds them away. ↑/↓ walk the rows shown, past the headers. */
export const Grouped: Story = {
  args: { keyboardNav: true, group: { id: "status", key: (r: Row) => r.status, label: (key: string) => <StatusBadge value={key} /> } },
}
const APPS = ["payments-api", "checkout-web", "search-indexer", "orders-worker", "ledger-sync", "media-resizer", "notifications", "auth-gateway"]
const STATUSES = ["Running", "Running", "Running", "Running", "Running", "Running", "Running", "Pending", "Evicted", "CrashLoopBackOff", "Completed"]

/** Pods as a large cluster lists them: invented names, a mix of statuses, Evicted ones among them. */
function manyRows(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `${APPS[i % APPS.length]}-${(((i + 1) * 2654435761) >>> 0).toString(36).padStart(5, "0").slice(-5)}-${i.toString(36).padStart(3, "0")}`,
    status: STATUSES[(i * 7) % STATUSES.length],
    restarts: (i * 13) % 17 === 0 ? (i * 31) % 240 : (i * 7) % 3,
  }))
}

/**
 * 5,000 rows, 25 tall. Only the rows in view are rendered, so scrolling,
 * sorting, search, grouping and ↑/↓ stay quick however long the list is.
 */
export const ThousandsOfRows: Story = {
  args: { rows: manyRows(5000), pageSize: 25, keyboardNav: true },
}
/** The same 5,000 rows grouped by status: each group folds away from its header. */
export const ThousandsOfRowsGrouped: Story = {
  args: { ...ThousandsOfRows.args, group: { id: "status", key: (r: Row) => r.status, label: (key: string) => <StatusBadge value={key} /> } },
}
export const Loading: Story = { args: { loading: true } }
export const Empty: Story = { args: { rows: [] } }
export const Error: Story = { args: { error: <ErrorState error={{ status: 503, message: "cluster edge-ap-south-1 is unreachable: dial tcp: i/o timeout" }} /> } }
/** A long message wraps instead of widening the table past its columns. */
export const LongError: Story = {
  args: {
    error: (
      <ErrorState
        error={{ status: 404, message: 'the server doesn\'t have a resource type "grafanadatasources.grafana.integreatly.org" in cluster hub (https://kubernetes.default.svc/apis/grafana.integreatly.org/v1beta1/namespaces/monitoring/grafanadatasources)' }}
      />
    ),
  },
  decorators: [(Story) => <div className="max-w-md"><Story /></div>],
}
export const WithRowActions: Story = { args: { rowActions: () => <Button size="xs" variant="outline">Logs</Button> } }
/** Tab into the table, then ↑/↓ to move, ←/→ to page, Space to select, Enter to go to the row, A for actions, Esc to clear. */
export const KeyboardNavigation: Story = {
  render: (args) => {
    const [selected, setSelected] = useState<string>()
    return (
      <div className="flex flex-col gap-2">
        <DataTable
          {...args}
          selectedId={selected}
          onSelect={(r) => setSelected(r?.name)}
          rowActions={(r) => (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost" aria-label={`Actions for ${r.name}`}>
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem>Restart</DropdownMenuItem>
                <DropdownMenuItem>View logs</DropdownMenuItem>
                <DropdownMenuItem variant="destructive">Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        />
        <p className="text-xs text-muted-foreground">Selected: {selected ?? "none"}</p>
      </div>
    )
  },
}

/** No table takes the keyboard on arrival; T goes to the first one, then steps to the next, ⇧T back. */
export const MultipleTables: Story = {
  render: (args) => {
    const [selected, setSelected] = useState<string>()
    return (
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Pods</h3>
          <DataTable {...args} pageSize={5} selectedId={selected} onSelect={(r) => setSelected(r?.name)} />
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Events</h3>
          <DataTable {...args} rows={rows.slice(10)} pageSize={5} rowActions={() => <Button size="xs" variant="outline">Logs</Button>} />
        </section>
      </div>
    )
  },
}

export const Selectable: Story = {
  render: (args) => {
    const [selected, setSelected] = useState<string>()
    return (
      <div className="flex flex-col gap-2">
        <DataTable {...args} selectedId={selected} onSelect={(r) => setSelected(r?.name)} />
        <p className="text-xs text-muted-foreground">Selected: {selected ?? "none"}</p>
      </div>
    )
  },
}
