import type { Meta, StoryObj } from "@storybook/react-vite"
import { useResource } from "@/api/hooks"
import { IDP_TYPES } from "@/api/idpHooks"
import type { ResourceView } from "@/api/idp"
import type { ClusterObject } from "@/api/types"
import { Skeleton } from "@/components/ui/skeleton"
import { ViewBuilder } from "./ViewBuilder"

function BuilderFor({ name }: { name: string }) {
  const view = useResource({ ...IDP_TYPES.resourceViews, name })
  if (!view.data) return <Skeleton className="h-screen" />
  return <ViewBuilder view={view.data as ClusterObject<ResourceView>} />
}

const meta = {
  title: "Organisms/Studio/ViewBuilder",
  component: BuilderFor,
  parameters: { layout: "fullscreen" },
  args: { name: "deployments" },
  argTypes: { name: { control: "select", options: ["deployments", "pods", "services", "argocd-applications", "cnpg-clusters", "flux-kustomizations"] } },
} satisfies Meta<typeof BuilderFor>
export default meta
type Story = StoryObj<typeof meta>

/** A type with tabs, actions and a topology. */
export const Deployments: Story = {}
/** A CRD's view, which replaces the type's columns. */
export const ArgoApplications: Story = { args: { name: "argocd-applications" } }
/** Jordan can open the builder component but cannot save. */
export const CannotSave: Story = { parameters: { persona: "jordan" } }
