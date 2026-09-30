import type { Meta, StoryObj } from "@storybook/react-vite"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "./PageHeader"

const meta = { title: "Molecules/PageHeader", component: PageHeader, args: { title: "payments-api" } } satisfies Meta<typeof PageHeader>
export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
export const WithIconAndDescription: Story = { args: { icon: "box", description: "Deployment in payments, prod-eu-west-1" } }
export const WithBreadcrumbsAndActions: Story = {
  args: {
    icon: "box",
    crumbs: [{ label: "Deployments", to: "/r/apps/deployments" }, { label: "payments-api" }],
    actions: (
      <Button size="sm">
        <Plus /> Restart
      </Button>
    ),
  },
}
/** No title: only the breadcrumb trail shows, e.g. above a table that names itself. */
export const CrumbsOnly: Story = { args: { title: undefined, crumbs: [{ label: "Explore", to: "/explore" }, { label: "core", to: "/explore/core" }, { label: "Pods" }] } }
