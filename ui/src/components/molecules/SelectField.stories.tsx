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
