import type { Meta, StoryObj } from "@storybook/react-vite"
import { MetadataTable } from "./MetadataTable"

const meta = { title: "Molecules/MetadataTable", component: MetadataTable } satisfies Meta<typeof MetadataTable>
export default meta
type Story = StoryObj<typeof meta>

export const Labels: Story = {
  args: {
    noun: "labels",
    entries: {
      app: "payments-api",
      "app.kubernetes.io/part-of": "payments",
      "app.kubernetes.io/version": "2.14.1",
      "pod-template-hash": "7d9f8c6b4",
      team: "payments",
    },
  },
}

export const LongAnnotations: Story = {
  args: {
    noun: "annotations",
    entries: {
      ...Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`example.com/annotation-${i}`, `value-${i}`])),
      "kubectl.kubernetes.io/last-applied-configuration": JSON.stringify({ apiVersion: "v1", kind: "Pod", metadata: { name: "payments-api", namespace: "payments" }, spec: { containers: [{ name: "api", image: "ghcr.io/example/payments-api:2.14.1" }] } }),
    },
  },
}

export const Empty: Story = { args: { noun: "labels", entries: undefined } }
