import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import type { FieldSpec } from "@/api/idp"
import { FieldControl, validateField } from "./FieldControl"

const clusters = [
  { name: "prod-eu-west-1", environment: "production" as const },
  { name: "staging-eu-west-1", environment: "staging" as const },
  { name: "dev-kind", environment: "development" as const },
]

function Harness({ field, initial }: { field: FieldSpec; initial?: unknown }) {
  const [value, setValue] = useState<unknown>(initial ?? field.default)
  const [touched, setTouched] = useState(false)
  return (
    <div className="flex w-80 flex-col gap-3" onBlur={() => setTouched(true)}>
      <FieldControl field={field} value={value} onChange={setValue} error={touched ? validateField(field, value) : undefined} options={{ clusters, namespaces: ["default", "payments", "storefront"] }} />
      <pre className="rounded bg-muted p-2 font-mono text-xs">{JSON.stringify(value)}</pre>
    </div>
  )
}

const meta = { title: "Molecules/FieldControl", component: Harness } satisfies Meta<typeof Harness>
export default meta
type Story = StoryObj<typeof meta>

export const Text: Story = { args: { field: { name: "name", label: "Name", type: "text", required: true, placeholder: "checkout-api", pattern: "^[a-z][-a-z0-9]*$", patternMessage: "Lowercase letters, digits and dashes." } } }
export const Invalid: Story = { args: { field: { name: "name", label: "Name", type: "text", pattern: "^[a-z][-a-z0-9]*$", patternMessage: "Lowercase letters, digits and dashes." }, initial: "Checkout_API" } }
export const Number: Story = { args: { field: { name: "replicas", label: "Replicas", type: "number", default: 2, min: 1, max: 20, help: "Between 1 and 20." } } }
export const Select: Story = { args: { field: { name: "size", label: "Size", type: "select", options: ["10Gi", "50Gi", "100Gi"], default: "10Gi" } } }
export const Boolean: Story = { args: { field: { name: "expose", label: "Create a Service", type: "boolean", default: true } } }
export const Cluster: Story = { args: { field: { name: "cluster", label: "Cluster", type: "cluster", required: true } } }
export const Namespace: Story = { args: { field: { name: "namespace", label: "Namespace", type: "namespace", required: true } } }
export const KeyValue: Story = { args: { field: { name: "annotations", label: "Annotations", type: "keyvalue", default: { owner: "sam@acme.io" } } } }
export const Textarea: Story = { args: { field: { name: "notes", label: "Notes", type: "textarea" } } }
