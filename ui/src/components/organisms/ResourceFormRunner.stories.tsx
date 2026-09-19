import type { Meta, StoryObj } from "@storybook/react-vite"
import { useResourceForm } from "@/api/idpHooks"
import { Skeleton } from "@/components/ui/skeleton"
import { ResourceFormRunner } from "./ResourceFormRunner"

function FormByName({ name, layout, preview, initialValues }: { name: string; layout?: "full" | "compact"; preview?: boolean; initialValues?: Record<string, unknown> }) {
  const form = useResourceForm(name)
  if (!form.data) return <Skeleton className="h-96" />
  return <ResourceFormRunner form={form.data} layout={layout} preview={preview} initialValues={initialValues} />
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
