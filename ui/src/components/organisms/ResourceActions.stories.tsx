import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, waitFor, within } from "storybook/test"
import { useResource } from "@/api/hooks"
import { useView } from "@/api/idpHooks"
import type { ObjectRef } from "@/api/types"
import { Skeleton } from "@/components/ui/skeleton"
import { ResourceActions } from "./ResourceActions"

function ActionsFor({ objRef, variant }: { objRef: ObjectRef; variant: "menu" | "buttons" }) {
  const obj = useResource(objRef)
  const view = useView(objRef.group, objRef.resource)
  if (!obj.data) return <Skeleton className="h-8 w-60" />
  return <ResourceActions target={{ ...objRef, namespaced: !!objRef.namespace }} obj={obj.data} actions={view?.spec.actions} variant={variant} />
}

const deploy: ObjectRef = { cluster: "staging-eu-west-1", group: "apps", version: "v1", resource: "deployments", namespace: "storefront", name: "storefront-web" }

const meta = { title: "Organisms/ResourceActions", component: ActionsFor, args: { objRef: deploy, variant: "buttons" } } satisfies Meta<typeof ActionsFor>
export default meta
type Story = StoryObj<typeof meta>

/** Edit, with the rest behind its chevron: Scale opens an input dialog, Restart asks for confirmation (both View actions), then Delete. */
export const DeploymentButtons: Story = {}
export const DeploymentMenu: Story = { args: { variant: "menu" } }
const argoApp: ObjectRef = { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "payments-staging" }
const pod: ObjectRef = { cluster: "mgmt-eu-west", group: "", version: "v1", resource: "pods", namespace: "argocd", name: "argocd-application-controller-0" }

/** Created by the Argo CD application form, so Edit opens that form in a dialog, prefilled from the object. */
export const ArgoEditWithForm: Story = { args: { objRef: argoApp } }
/** Bootstrapped by hand, not through the form: Edit still opens the form for Applications, which patches only what changes, and whose manifest can be edited too. */
export const ArgoNotFromForm: Story = { args: { objRef: { ...argoApp, name: "kubernetic" }, variant: "menu" } }
/** Sam may create and patch applications but not delete them. */
export const ArgoNoDeleteForSam: Story = { args: { objRef: argoApp, variant: "menu" }, parameters: { persona: "sam" } }
/** No Form targets pods, so a row's Edit is the object's YAML (the detail page has its YAML tab instead). */
export const PodEditYaml: Story = { args: { objRef: pod, variant: "menu" } }
/** On-call may delete pods but not replace them: Edit (as YAML, an update) is disabled, with the reason. */
export const PodDeleteOnlyForOnCall: Story = { args: { objRef: pod, variant: "menu" }, parameters: { persona: "jordan" } }
const secret: ObjectRef = { cluster: "prod-eu-west-1", group: "", version: "v1", resource: "secrets", namespace: "payments", name: "payments-db-app" }
/** A Secret's Edit opens on its values, decoded, all in one text; "Manifest" is the whole object, in base64. */
export const SecretEditValues: Story = {
  args: { objRef: secret },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole("button", { name: /^Edit/ }))
    const text = () => canvasElement.ownerDocument.querySelector("[role=dialog] .cm-content")?.textContent ?? ""
    await waitFor(() => expect(text()).toContain('port: "5432"'))
    await userEvent.click(await body.findByRole("radio", { name: "Manifest" }))
    await waitFor(() => expect(text()).toContain(`port: ${btoa("5432")}`))
    await userEvent.click(await body.findByRole("radio", { name: "Values" }))
    await waitFor(() => expect(text()).toContain('port: "5432"'))
  },
}
export const ArgoSync: Story = { args: { objRef: { cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "storefront-prod-us" } } }
/** In production, Sam can read but not act: actions are disabled with the reason. */
export const DisabledByPolicy: Story = { args: { objRef: { ...deploy, cluster: "prod-eu-west-1", namespace: "payments", name: "payments-api" } }, parameters: { persona: "sam" } }
