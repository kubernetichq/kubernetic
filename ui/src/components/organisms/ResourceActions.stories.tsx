import type { Meta, StoryObj } from "@storybook/react-vite"
import { useResource } from "@/api/hooks"
import { useResourceView } from "@/api/idpHooks"
import type { ObjectRef } from "@/api/types"
import { Skeleton } from "@/components/ui/skeleton"
import { ResourceActions } from "./ResourceActions"

function ActionsFor({ objRef, variant }: { objRef: ObjectRef; variant: "menu" | "buttons" }) {
  const obj = useResource(objRef)
  const view = useResourceView(objRef.group, objRef.resource)
  if (!obj.data) return <Skeleton className="h-8 w-60" />
  return <ResourceActions target={{ ...objRef, namespaced: !!objRef.namespace }} obj={obj.data} actions={view?.spec.actions} variant={variant} />
}

const deploy: ObjectRef = { cluster: "staging-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "storefront", name: "storefront-web" }

const meta = { title: "Organisms/ResourceActions", component: ActionsFor, args: { objRef: deploy, variant: "buttons" } } satisfies Meta<typeof ActionsFor>
export default meta
type Story = StoryObj<typeof meta>

/** Scale opens an input dialog; Restart asks for confirmation. Both are ResourceView actions. */
export const DeploymentButtons: Story = {}
export const DeploymentMenu: Story = { args: { variant: "menu" } }
export const ArgoSync: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "storefront-prod-us" } } }
/** In production, Sam can read but not act: actions are disabled with the reason. */
export const DisabledByPolicy: Story = { args: { objRef: { ...deploy, cluster: "prod-eu-west-1", namespace: "payments", name: "payments-api" } }, parameters: { persona: "sam" } }
