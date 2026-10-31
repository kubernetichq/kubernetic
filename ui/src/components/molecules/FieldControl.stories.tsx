import type { Meta, StoryObj } from "@storybook/react-vite"
import { useState } from "react"
import type { FieldSpec } from "@/api/idp"
import { FieldControl, validateField, type FieldOptions } from "./FieldControl"

const clusters = [
  { name: "prod-eu-west-1", environment: "production" as const },
  { name: "staging-eu-west-1", environment: "staging" as const },
  { name: "dev-kind", environment: "development" as const },
]

function Harness({ field, initial, options = { clusters, namespaces: ["default", "payments", "storefront"] } }: { field: FieldSpec; initial?: unknown; options?: FieldOptions }) {
  const [value, setValue] = useState<unknown>(initial ?? field.default)
  const [touched, setTouched] = useState(false)
  return (
    <div className="flex w-80 flex-col gap-3" onBlur={() => setTouched(true)}>
      <FieldControl field={field} value={value} onChange={setValue} error={touched ? validateField(field, value) : undefined} options={options} />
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
/** One option: there is nothing to choose, so it is picked. */
export const SoleOption: Story = { args: { field: { name: "tier", label: "Tier", type: "select", required: true, options: ["standard"] } } }
export const Boolean: Story = { args: { field: { name: "expose", label: "Create a Service", type: "boolean", default: true } } }
export const Cluster: Story = { args: { field: { name: "cluster", label: "Cluster", type: "cluster", required: true } } }
export const Namespace: Story = { args: { field: { name: "namespace", label: "Namespace", type: "namespace", required: true } } }
/** The user may not list namespaces in the cluster: they type the name of one they work in. */
export const NamespaceUnlisted: Story = { args: { field: { name: "namespace", label: "Namespace", type: "namespace", required: true }, options: { clusters, namespaces: [], namespacesForbidden: true } } }
export const KeyValue: Story = { args: { field: { name: "annotations", label: "Annotations", type: "keyvalue", default: { owner: "sam@acme.io" } } } }
export const Textarea: Story = { args: { field: { name: "notes", label: "Notes", type: "textarea" } } }
export const Icon: Story = { args: { field: { name: "icon", label: "Icon", type: "icon" }, initial: "server" } }
/** Options listed from the cluster: here, every Page on the hub. */
export const SelectFromQuery: Story = {
  args: {
    field: {
      name: "page",
      label: "Page",
      type: "select",
      optionsFrom: { query: { cluster: "mgmt-eu-west", group: "portal.kubernetic.com", version: "v1alpha1", resource: "pages" }, value: "metadata.name", label: "spec.title" },
    },
    initial: "home",
  },
}
/** Lists nest and reorder (arrows, or drag an item's header): a Profile's sections and their pages. */
export const List: Story = {
  args: {
    field: {
      name: "sections",
      label: "Sections",
      type: "list",
      itemLabel: "section",
      itemTitle: "title",
      required: true,
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        {
          name: "items",
          label: "Pages",
          type: "list",
          itemLabel: "page",
          itemTitle: "page",
          // One field per item: rows of just that control.
          fields: [{ name: "page", label: "Page", type: "text", required: true }],
        },
      ],
    },
    initial: [
      { title: "Delivery", items: [{ page: "argocd" }, { page: "flux" }] },
      { title: "Operations", items: [{ page: "events" }] },
    ],
  },
  decorators: [(Story) => <div className="w-[36rem] [&>div]:w-full"><Story /></div>],
}
