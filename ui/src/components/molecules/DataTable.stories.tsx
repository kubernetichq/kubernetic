import type { Meta, StoryObj } from "@storybook/react-vite"
import { Ellipsis } from "lucide-react"
import { useEffect, useState } from "react"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { formatAge } from "@/lib/k8s"
import { DataTable } from "./DataTable"
import { ErrorState } from "./ErrorState"
import { useFlashes } from "./useFlashes"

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
/** Every two seconds a row's status or restarts change: the row is lit once, as that cell fades to its new value. */
export const Changing: Story = {
  render: function Changing(args) {
    const [live, setLive] = useState(() => rows.slice(0, 8))
    useEffect(() => {
      let n = 0
      const timer = setInterval(() => {
        const at = (n * 3) % 8
        const status = n++ % 2 === 0
        setLive((all) => all.map((r, i) => (i !== at ? r : status ? { ...r, status: r.status === "Running" ? "Pending" : "Running" } : { ...r, restarts: r.restarts + 1 })))
      }, 2000)
      return () => clearInterval(timer)
    }, [])
    const flashOf = useFlashes(live, "story", args.getRowId, () => true, [
      { id: "status", value: (r) => r.status },
      { id: "restarts", value: (r) => String(r.restarts) },
    ])
    return <DataTable {...args} rows={live} flashOf={flashOf} />
  },
}
interface Pod {
  name: string
  containers: number
  ready: number
  status: string
  restarts: number
  ageMs: number
}

const APPS = ["payments-api", "checkout-web", "search-indexer", "orders-worker", "ledger-sync", "media-resizer", "notifications", "auth-gateway"]
const STATUSES = ["Running", "Running", "Running", "Running", "Running", "Running", "Running", "Pending", "Evicted", "CrashLoopBackOff", "Completed"]
const NOW = Date.now()
const MINUTE = 60_000

/** Pods as a large cluster lists them: invented names, a mix of statuses, Evicted ones among them. */
function manyPods(count: number): Pod[] {
  return Array.from({ length: count }, (_, i) => {
    const status = STATUSES[(i * 7) % STATUSES.length]
    const containers = 1 + ((i * 5) % 3)
    // Running pods are all ready, but for one in 23 whose sidecar isn't yet; a crashing pod has one container down.
    const ready = status === "Running" ? containers - (i % 23 === 0 && containers > 1 ? 1 : 0) : status === "CrashLoopBackOff" ? containers - 1 : 0
    return {
      name: `${APPS[i % APPS.length]}-${(((i + 1) * 2654435761) >>> 0).toString(36).padStart(5, "0").slice(-5)}-${i.toString(36).padStart(3, "0")}`,
      containers,
      ready,
      status,
      restarts: status === "CrashLoopBackOff" ? 20 + ((i * 31) % 220) : status === "Pending" || (i * 7) % 3 === 0 ? 0 : (i * 13) % 4,
      // From a few minutes to about 90 days, spread unevenly as rollouts leave them.
      ageMs: (((i * 7919) % 1000) ** 2 / 1000) * 130 * MINUTE + 2 * MINUTE,
    }
  })
}

const podColumns = [
  { id: "name", header: "Name", cell: (p: Pod) => <span className="font-medium">{p.name}</span>, sortValue: (p: Pod) => p.name },
  { id: "ready", header: "Ready", cell: (p: Pod) => `${p.ready}/${p.containers}`, sortValue: (p: Pod) => p.ready / p.containers },
  { id: "status", header: "Status", cell: (p: Pod) => <StatusBadge value={p.status} />, sortValue: (p: Pod) => p.status },
  { id: "restarts", header: "Restarts", align: "right" as const, cell: (p: Pod) => p.restarts, sortValue: (p: Pod) => p.restarts },
  { id: "age", header: "Age", align: "right" as const, cell: (p: Pod) => formatAge(new Date(NOW - p.ageMs).toISOString(), NOW), sortValue: (p: Pod) => p.ageMs },
]

const PODS = manyPods(5000)

/**
 * 5,000 pods with `kubectl get pods`' columns, 25 rows tall. Only the rows in
 * view are rendered, so scrolling, sorting, search, grouping and ↑/↓ stay
 * quick however long the list is.
 */
export const ThousandsOfRows: Story = {
  render: () => <DataTable rows={PODS} columns={podColumns} getRowId={(p) => p.name} searchText={(p) => p.name} pageSize={25} keyboardNav />,
}
/** The same 5,000 pods grouped by status: each group folds away from its header. */
export const ThousandsOfRowsGrouped: Story = {
  render: () => (
    <DataTable
      rows={PODS}
      columns={podColumns}
      getRowId={(p) => p.name}
      searchText={(p) => p.name}
      pageSize={25}
      keyboardNav
      group={{ id: "status", key: (p) => p.status, label: (key) => <StatusBadge value={key} /> }}
    />
  ),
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
