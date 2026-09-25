import type { Meta, StoryObj } from "@storybook/react-vite"
import { usePage } from "@/api/idpHooks"
import type { Widget } from "@/api/idp"
import { ErrorState } from "@/components/molecules/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { PageCanvas } from "./PageCanvas"

/** Loads a Page CR from the fake hub cluster and renders it. */
function PageByName({ name }: { name: string }) {
  const page = usePage(name)
  if (page.isPending) return <Skeleton className="h-96" />
  if (page.isError) return <ErrorState error={page.error} />
  return <PageCanvas widgets={page.data.spec.widgets} />
}

const meta = {
  title: "Organisms/PageCanvas",
  component: PageByName,
  parameters: { layout: "fullscreen" },
  decorators: [(S) => <div className="bg-muted/30 p-6"><S /></div>],
  argTypes: { name: { control: "select", options: ["home", "workloads", "events", "argocd", "payments", "nodes", "storage", "namespaces", "configuration", "networking", "certificates", "self-service", "studio", "access"] } },
} satisfies Meta<typeof PageByName>
export default meta
type Story = StoryObj<typeof meta>

export const FleetOverview: Story = { args: { name: "home" } }
export const Workloads: Story = { args: { name: "workloads" } }
export const ArgoCD: Story = { args: { name: "argocd" } }
export const Payments: Story = { args: { name: "payments" } }
export const Nodes: Story = { args: { name: "nodes" } }
export const Storage: Story = { args: { name: "storage" } }
export const Namespaces: Story = { args: { name: "namespaces" } }
export const Configuration: Story = { args: { name: "configuration" } }
export const Networking: Story = { args: { name: "networking" } }
export const Certificates: Story = { args: { name: "certificates" } }
export const Events: Story = { args: { name: "events" } }
export const SelfService: Story = { args: { name: "self-service" } }
/** Sam (team-payments) sees payments only; the fan-out silently skips what Sam can't list. */
export const PaymentsAsDeveloper: Story = { args: { name: "payments" }, parameters: { persona: "sam" } }

const inline: Widget[] = [
  { id: "pods", type: "stat", title: "Pods running", colSpan: 6, icon: "box", showTotal: true, query: { cluster: "{{scope.cluster}}", group: "", version: "v1", resource: "pods" }, where: [{ path: "$status", op: "eq", value: "Running" }] },
  { id: "note", type: "markdown", colSpan: 6, content: "The stat reads the top bar's cluster, `{{scope.cluster}}`: here **{{scope.cluster}}**." },
]
/** Widgets defined inline rather than loaded from a Page CR. */
export const InlineWidgets: StoryObj<typeof PageCanvas> = { render: () => <PageCanvas widgets={inline} /> }
/** The same widgets looked at through one cluster, as picked in the top bar. */
export const InlineWidgetsScoped: StoryObj<typeof PageCanvas> = { ...InlineWidgets, parameters: { scope: { cluster: "prod-eu-west-1" } } }
/** A page read through the top bar's cluster and namespace. */
export const WorkloadsScoped: Story = { args: { name: "workloads" }, parameters: { scope: { cluster: "prod-eu-west-1", namespace: "payments" } } }
/** Every request hangs: skeletons everywhere. */
export const Loading: Story = { args: { name: "home" }, parameters: { fakeBackend: { latency: Infinity } } }
/** Every request fails. */
export const BackendDown: Story = { args: { name: "home" }, parameters: { fakeBackend: { fail: { status: 500, message: "upstream connect error or disconnect/reset before headers" } } } }
