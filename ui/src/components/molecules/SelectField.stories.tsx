import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import { SelectField } from "./SelectField"

const KINDS = ["Pod", "Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "CronJob", "Service", "Ingress", "ConfigMap", "Secret", "Namespace", "Node", "PersistentVolume", "PersistentVolumeClaim", "StorageClass", "ServiceAccount", "Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding", "NetworkPolicy", "ResourceQuota", "LimitRange", "HorizontalPodAutoscaler", "PodDisruptionBudget", "Event", "Endpoints"]
const OPTIONS = KINDS.map((k) => ({ value: k.toLowerCase() + "s", label: k, keywords: [k] }))

const meta = {
  title: "Molecules/SelectField",
  component: SelectField,
  args: { label: "Resource type", value: "pods", options: OPTIONS, onChange: () => {} },
  render: function Render(args) {
    const [value, setValue] = useState(args.value)
    return (
      <div className="w-80">
        <SelectField {...args} value={value} onChange={setValue} />
      </div>
    )
  },
} satisfies Meta<typeof SelectField>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

/** A long list: typing keeps the best match in view at the top, however far it was scrolled; wiped out, the list is in its own order again. */
export const LongList: Story = {
  args: { label: "Operator", value: undefined, options: Array.from({ length: 400 }, (_, i) => `${["api", "backup", "cache", "cloud", "data", "edge", "log", "queue"][i % 8]}-${String(i).padStart(3, "0")}-operator`).sort().map((n) => ({ value: n, label: n })) },
}

const WORKLOADS = ["kube-prometheus-stack-prometheus-node-exporter", "kube-prometheus-stack-kube-state-metrics", "external-secrets-cert-controller", "coredns"]

/** Names longer than the field: the list widens to fit them, and one still cut short says all of it on hover. */
export const LongNames: Story = {
  args: { label: "Workload", value: WORKLOADS[0], options: WORKLOADS.map((w) => ({ value: w, label: `DaemonSet ${w} (3)` })) },
  render: function Render(args) {
    const [value, setValue] = useState(args.value)
    return (
      <div className="w-56">
        <SelectField {...args} value={value} onChange={setValue} />
      </div>
    )
  },
}
