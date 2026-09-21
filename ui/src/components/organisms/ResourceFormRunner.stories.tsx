import type { Meta, StoryObj } from "@storybook/react-vite"
import { useResource } from "@/api/hooks"
import { useFormEditValues, useResourceForm } from "@/api/idpHooks"
import type { ObjectRef } from "@/api/types"
import { Skeleton } from "@/components/ui/skeleton"
import { ResourceFormRunner } from "./ResourceFormRunner"

function FormByName({ name, layout, preview, initialValues }: { name: string; layout?: "full" | "compact"; preview?: boolean; initialValues?: Record<string, unknown> }) {
  const form = useResourceForm(name)
  if (!form.data) return <Skeleton className="h-96" />
  return <ResourceFormRunner form={form.data} layout={layout} preview={preview} initialValues={initialValues} />
}

/** Edit mode: fields read back from a live object (and the objects rendered with it). */
function EditForm({ name, objRef }: { name: string; objRef: ObjectRef }) {
  const form = useResourceForm(name)
  const obj = useResource(objRef)
  const values = useFormEditValues(form.data, obj.data, objRef)
  if (!form.data || !obj.data || !values.data) return <Skeleton className="h-96" />
  return <ResourceFormRunner form={form.data} edit={obj.data} initialValues={values.data.values} />
}

const meta = {
  title: "Organisms/ResourceFormRunner",
  component: FormByName,
  args: { name: "web-service" },
  argTypes: { name: { control: "select", options: ["web-service", "team-namespace", "persistent-volume", "argocd-application", "payments-preview", "page"] } },
} satisfies Meta<typeof FormByName>
export default meta
type Story = StoryObj<typeof meta>

export const WebService: Story = {}
export const TeamNamespace: Story = { args: { name: "team-namespace" } }
export const ArgoCDApplication: Story = { args: { name: "argocd-application" } }
export const NewPage: Story = { args: { name: "page" } }
export const Compact: Story = { args: { name: "payments-preview", layout: "compact" }, decorators: [(S) => <div className="max-w-md"><S /></div>] }
export const Preview: Story = { args: { preview: true } }
export const Prefilled: Story = { args: { initialValues: { cluster: "staging-eu-west-1", namespace: "payments", name: "ledger-api", image: "ghcr.io/acme/ledger-api:0.1.0" } } }
export const DeniedForDeveloper: Story = { args: { initialValues: { cluster: "prod-eu-west-1", namespace: "payments", name: "ledger-api", image: "ghcr.io/acme/ledger-api:0.1.0" } }, parameters: { persona: "sam" } }

/** Name is locked (it places the object); saving applies the manifest, keeping fields the form doesn't manage. */
export const EditArgoCDApplication: Story = {
  render: () => <EditForm name="argocd-application" objRef={{ cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "payments-staging" }} />,
}
/** Cluster, namespace and name are locked; "Create a Service" reflects whether the Service exists. */
export const EditWebService: Story = {
  render: () => <EditForm name="web-service" objRef={{ cluster: "staging-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-api" }} />,
}
