import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ConditionsTable } from "./ConditionsTable"
import { ConfirmDialog } from "./ConfirmDialog"
import { ErrorState, PartialErrorBanner } from "./ErrorState"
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
      <PartialErrorBanner
        errors={[
          { cluster: "edge-ap-south-1", status: 503, message: "dial tcp: i/o timeout" },
          { cluster: "edge-eu-central-1", status: 503, message: 'Get "https://edge-fra-01.acme.io:6443/apis/apps/v1/deployments?limit=500": tls: failed to verify certificate: x509: certificate signed by unknown authority (possibly because of "crypto/rsa: verification error" while trying to verify candidate authority certificate "kubernetes")' },
        ]}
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
export const LogsLoading: Story = { render: () => <LogViewer lines={undefined} loading /> }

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
