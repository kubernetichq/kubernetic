import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, waitFor, within } from "storybook/test"
import { useResource, useResourceList } from "@/api/hooks"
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

/** An install plan nobody approved yet: its name is OLM's, made up. */
function WaitingPlan() {
  const type = { cluster: "ocp-eu-central-1", group: "operators.coreos.com", version: "v1alpha1", resource: "installplans" }
  const plan = useResourceList(type).data?.items.find((o) => o.spec?.approved === false)
  return plan ? <ActionsFor objRef={{ ...type, namespace: plan.metadata.namespace, name: plan.metadata.name }} variant="buttons" /> : <Skeleton className="h-8 w-60" />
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

/** It waits for someone to approve it, so that is its main button (its view's `primary`); Edit is in the menu. */
export const PrimaryAction: Story = { render: () => <WaitingPlan /> }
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
const helmRelease: ObjectRef = { cluster: "prod-us-east-1", group: "helm.toolkit.fluxcd.io", version: "v2", resource: "helmreleases", namespace: "flux-system", name: "metrics-server" }
/** An action's `before`: "Reconcile with source" annotates what the release reads first, and its confirmation shows each object's patch. */
export const FluxReconcileWithSource: Story = {
  args: { objRef: helmRelease },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole("button", { name: /^More actions/ }))
    await userEvent.click(await body.findByRole("menuitem", { name: /^Reconcile with source/ }))
    await userEvent.click(await body.findByText(/patches of 3 objects/))
    const text = () => canvasElement.ownerDocument.querySelector("[role=alertdialog] .cm-content, [role=dialog] .cm-content")?.textContent ?? ""
    await waitFor(() => expect(text()).toContain("# HelmRepository flux-system/metrics-server"))
    await expect(text()).toContain("# HelmChart flux-system/flux-system-metrics-server")
  },
}
/** In production, Sam can read but not act: actions are disabled with the reason. */
export const DisabledByPolicy: Story = { args: { objRef: { ...deploy, cluster: "prod-eu-west-1", namespace: "payments", name: "payments-api" } }, parameters: { persona: "sam" } }
const rollout: ObjectRef = { cluster: "prod-eu-west-1", group: "argoproj.io", version: "v1alpha1", resource: "rollouts", namespace: "storefront", name: "recommendations" }
/** An action's `status`: Promote writes the status its controller reads, as on-call may, and nothing else. */
export const ArgoRolloutPromote: Story = {
  args: { objRef: rollout },
  parameters: { persona: "jordan" },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole("button", { name: /^More actions/ }))
    await userEvent.click(await body.findByRole("menuitem", { name: /^Promote(?! fully)/ }))
    await userEvent.click(await body.findByText(/Show changes/))
    await waitFor(() => expect(canvasElement.ownerDocument.querySelector("[role=alertdialog] .cm-content")?.textContent ?? "").toContain("pauseConditions: null"))
  },
}
/** An action's `replace`: Undo takes the template of the revision picked, as a patch of what differs. */
export const ArgoRolloutUndo: Story = {
  args: { objRef: rollout },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole("button", { name: /^More actions/ }))
    await userEvent.click(await body.findByRole("menuitem", { name: /^Undo/ }))
    // Its options are the cluster's: none to pick until they are listed.
    await waitFor(() => expect(body.getByRole("combobox")).toBeEnabled())
    await userEvent.click(await body.findByRole("combobox"))
    await userEvent.click(await body.findByRole("option", { name: /^Revision 1/ }))
    await userEvent.click(await body.findByText(/Show changes/))
    await waitFor(() => expect(canvasElement.ownerDocument.querySelector("[role=dialog] .cm-content")?.textContent ?? "").toContain("recommendations:1.8.0"))
  },
}
/** Submit, from a workflow template, asks for the parameters it declares. */
export const ArgoWorkflowTemplateSubmit: Story = {
  args: { objRef: { cluster: "staging-eu-west-1", group: "argoproj.io", version: "v1alpha1", resource: "workflowtemplates", namespace: "storefront", name: "release" } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole("button", { name: /^More actions/ }))
    await waitFor(() => expect(body.getByRole("menuitem", { name: /^Submit/ })).not.toHaveAttribute("aria-disabled"))
    await userEvent.click(body.getByRole("menuitem", { name: /^Submit/ }))
    await waitFor(() => expect(body.getByRole("dialog")).toHaveTextContent("The branch, tag or commit to release."))
  },
}
/** An action's `form`: Start opens the Form that asks for the pipeline's own parameters, filled in from it. */
export const TektonPipelineStart: Story = {
  args: { objRef: { cluster: "staging-eu-west-1", group: "tekton.dev", version: "v1", resource: "pipelines", namespace: "storefront", name: "storefront-build" } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole("button", { name: /^More actions/ }))
    // Disabled until discovery says what the Form creates.
    await waitFor(() => expect(body.getByRole("menuitem", { name: /^Start/ })).not.toHaveAttribute("aria-disabled"))
    await userEvent.click(body.getByRole("menuitem", { name: /^Start/ }))
    await waitFor(() => expect(body.getByRole("dialog")).toHaveTextContent("The branch, tag or commit to build."))
  },
}
