import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect } from "storybook/test"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ConditionsTable } from "./ConditionsTable"
import { ConfirmDialog } from "./ConfirmDialog"
import { ErrorState } from "./ErrorState"
import { KeyValueList } from "./KeyValueList"
import { LogViewer } from "./LogViewer"
import { Markdown } from "./Markdown"
import { PermissionGate } from "./PermissionGate"
import { SearchInput } from "./SearchInput"
import { YamlEditor } from "./YamlEditor"

const meta = { title: "Molecules/Misc" } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** A control the user's policies don't allow stays visible, disabled, and says why on hover. */
export const PermissionGated: Story = {
  render: () => (
    <div className="flex gap-2">
      <PermissionGate allowed>
        <Button size="sm">Allowed</Button>
      </PermissionGate>
      <PermissionGate allowed={false}>
        <Button size="sm" disabled>
          Not allowed
        </Button>
      </PermissionGate>
    </div>
  ),
}

export const Search: Story = {
  render: () => {
    const [v, setV] = useState("payments")
    return <SearchInput value={v} onChange={setV} className="w-72" />
  },
}

export const KeyValues: Story = {
  render: () => (
    <KeyValueList
      className="max-w-lg"
      items={[
        { label: "Node", value: <span className="font-mono">gke-prod-eu-default-pool-8f3k2x9q-lm4p</span> },
        { label: "Pod IP", value: <span className="font-mono">10.12.4.19</span> },
        { label: "QoS class", value: "Burstable" },
        { label: "Controlled by", value: "ReplicaSet/payments-api-7d9f8c6b4" },
      ]}
    />
  ),
}

export const Conditions: Story = {
  render: () => (
    <ConditionsTable
      conditions={[
        { type: "Ready", status: "Unknown", reason: "NodeStatusUnknown", message: "Kubelet stopped posting node status.", lastTransitionTime: new Date(Date.now() - 47 * 60_000).toISOString() },
        { type: "MemoryPressure", status: "False", reason: "KubeletHasSufficientMemory", message: "kubelet has sufficient memory available" },
      ]}
    />
  ),
}

export const Confirm: Story = {
  render: () => {
    const [open, setOpen] = useState(true)
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open</Button>
        <ConfirmDialog open={open} onOpenChange={setOpen} title="Delete pod payments-worker-5c8d-x2k9q?" description="The ReplicaSet will create a replacement." confirmLabel="Delete" destructive onConfirm={() => setOpen(false)} />
      </>
    )
  },
}

export const Errors: Story = {
  render: () => (
    <div className="grid max-w-3xl gap-4">
      <ErrorState error={{ status: 403, message: 'pods is forbidden: User "sam@acme.io" cannot list resource "pods" in API group "" in the namespace "storefront" in cluster prod-eu-west-1' }} />
      <ErrorState error={{ status: 503, message: 'cluster edge-ap-south-1 is unreachable: Get "https://edge-mum-01.acme.io:6443/api": dial tcp: i/o timeout' }} />
      <ErrorState
        error={{
          status: 401,
          reason: "LoginRequired",
          cluster: "prod-eu-west-1",
          message: 'your login to cluster prod-eu-west-1 has expired: Post "https://34.147.61.35/apis/authentication.k8s.io/v1/selfsubjectreviews": getting credentials: exec: executable gke-gcloud-auth-plugin failed with exit code 1',
        }}
      />
      <ErrorState
        error={{
          status: 403,
          reason: "ClusterLimitExceeded",
          message:
            "cluster prod-us-east-1 is not reached: this installation reaches 2 clusters without a license key, the hub's own included, and 3 are registered (the oldest are reached first). To reach more, contact us: https://www.kubernetic.com/pricing",
        }}
      />
    </div>
  ),
}

export const Logs: Story = {
  render: () => (
    <LogViewer
      lines={[
        '2026-09-19T09:12:01Z {"level":"info","msg":"starting payments-worker","version":"3.9.0-rc.1"}',
        '2026-09-19T09:12:02Z {"level":"warn","msg":"database connection attempt failed","attempt":1}',
        "2026-09-19T09:12:04Z panic: run migrations: schema version mismatch (want >= 41, have 39)",
      ]}
    />
  ),
}

/** A stack trace a JSON line holds in one field reads line by line; what isn't JSON stays as written. */
export const LogsStackTrace: Story = {
  render: () => (
    <LogViewer
      lines={[
        '2026-09-19T09:12:01Z {"level":"INFO","message":"reading C:\\\\new\\\\table"}',
        '2026-09-19T09:12:02Z {"level":"ERROR","message":"Request failed","stack_trace":"java.lang.IllegalStateException: no connection\\r\\n\\tat com.acme.Db.open(Db.java:42)\\n\\tat com.acme.Api.get(Api.java:17)\\nCaused by: java.net.ConnectException: refused\\n\\t... 2 more\\n"}',
        "2026-09-19T09:12:03Z opened C:\\new\\table",
      ]}
    />
  ),
  play: async ({ canvas }) => {
    const rows = [...canvas.getByRole("log").querySelectorAll("[data-line]")].map((r) => r.textContent ?? "")
    await expect(rows).toHaveLength(3)
    await expect(rows[0]).toContain("C:\\\\new\\\\table")
    await expect(rows[1].split("\n")).toHaveLength(6)
    await expect(rows[1]).toContain("\n\tat com.acme.Db.open(Db.java:42)\n")
    await expect(rows[2]).toContain("C:\\new\\table")
  },
}
export const LogsLoading: Story = { render: () => <LogViewer lines={undefined} loading /> }

/** A long log opens at its newest line and follows; scroll up to pause it, and "Jump to latest" to follow again. */
export const LogsFollowing: Story = {
  render: () => (
    <LogViewer
      title="payments-api-5d9f › api"
      toolbar={<span className="pb-2 text-xs text-muted-foreground">Container: api</span>}
      lines={Array.from({ length: 300 }, (_, i) => {
        const at = new Date(Date.UTC(2026, 8, 19, 9, 0, i)).toISOString()
        return i % 40 === 39
          ? `${at} {"level":"warn","msg":"slow request","path":"/api/checkout","duration_ms":${1200 + i}}`
          : `${at} {"level":"info","msg":"request completed","path":"/api/cart","status":200,"n":${i}}`
      })}
    />
  ),
}

/** Searched: matches are marked from the newest up, stepped through with Enter (down) and ⇧Enter (up), or shown alone. */
export const LogsSearched: Story = {
  ...LogsFollowing,
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(canvas.getByLabelText("Search the log…"), "slow request{Shift>}{Enter}{Enter}{/Shift}")
    await canvas.findByText("5/7")
  },
}

export const Yaml: Story = {
  render: () => {
    const [v, setV] = useState("apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: payments-api\n  namespace: payments\nspec:\n  replicas: 3\n")
    return <YamlEditor value={v} onChange={setV} height="220px" />
  },
}

export const MarkdownText: Story = {
  render: () => (
    <Markdown
      className="max-w-xl"
      content={"### team-payments\nOwns `payments-api` and the **payments-db** cluster.\nRunbooks: [payments/runbooks](https://github.com/acme/payments)\n\n- Staging is yours to change\n- Production ships through Argo CD"}
    />
  ),
}
