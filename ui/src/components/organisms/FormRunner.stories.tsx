import type { Meta, StoryObj } from "@storybook/react-vite"
import { useResource } from "@/api/hooks"
import { useFormEditValues, useFormOf, useForm } from "@/api/idpHooks"
import type { Form } from "@/api/idp"
import type { K8sObject, ObjectRef } from "@/api/types"
import { Skeleton } from "@/components/ui/skeleton"
import { FormRunner } from "./FormRunner"

function FormByName({ name, layout, preview, initialValues }: { name: string; layout?: "full" | "compact"; preview?: boolean; initialValues?: Record<string, unknown> }) {
  const form = useForm(name)
  if (!form.data) return <Skeleton className="h-96" />
  return <FormRunner form={form.data} layout={layout} preview={preview} initialValues={initialValues} />
}

/** Edit mode: the form that created a live object, fields read back from it (and the objects created with it). */
function EditForm({ objRef }: { objRef: ObjectRef }) {
  const obj = useResource(objRef)
  const form = useFormOf(obj.data)
  const values = useFormEditValues(form, obj.data, objRef)
  if (!form || !obj.data || !values.data) return <Skeleton className="h-96" />
  return <FormRunner form={form} edit={obj.data} initialValues={values.data.values} live={values.data.live} />
}

const meta = {
  title: "Organisms/FormRunner",
  component: FormByName,
  args: { name: "web-service" },
  // Forms default their cluster to the top bar's.
  parameters: { scope: { cluster: "staging-eu-west-1" } },
  argTypes: { name: { control: "select", options: ["web-service", "olm-subscription", "argo-workflow", "argo-cron-workflow", "namespace", "persistent-volume", "strimzi-kafka", "strimzi-topic", "strimzi-user", "argocd-application", "argocd-project", "payments-preview", "page", "flux-kustomization", "flux-helm-release", "keda-scaled-object", "keda-scaled-job", "keda-trigger-authentication", "keda-http-scaled-object", "opentelemetry-collector", "opentelemetry-instrumentation", "karpenter-node-pool", "karpenter-ec2-node-class", "secret-provider-class", "velero-schedule", "velero-restore", "sealed-secret", "gatekeeper-constraint", "tekton-pipeline-run", "argo-rollout-canary", "argo-rollout-blue-green", "argo-analysis-template", "metallb-address-pool", "metallb-l2-advertisement", "metallb-bgp-peer", "metallb-bgp-advertisement", "longhorn-recurring-job", "longhorn-backup-target", "capi-cluster", "knative-service", "knative-trigger"] } },
} satisfies Meta<typeof FormByName>
export default meta
type Story = StoryObj<typeof meta>

export const WebService: Story = {}
export const Namespace: Story = { args: { name: "namespace" } }
export const ArgoCDApplication: Story = { args: { name: "argocd-application" } }
/** Repositories are a list of plain URLs in the manifest. */
export const ArgoCDProject: Story = { args: { name: "argocd-project" } }
/** Parts of its manifest come only with the fields that fill them: `chart` or `chartRef`, by a nested `$when`. */
export const FluxHelmRelease: Story = { args: { name: "flux-helm-release" } }
/** Selects that list what the fields before them say: the cluster's Velero, then its backups. Namespaces are a list of plain names in the manifest. */
export const VeleroRestore: Story = { args: { name: "velero-restore" } }

/** Its triggers are a list whose items place a field deeper than its name: Authentication is `authenticationRef.name`. */
export const KedaScaledObject: Story = {
  args: {
    name: "keda-scaled-object",
    initialValues: { namespace: "payments", name: "payments-api", target: "payments-api", min: 2, triggers: [{ type: "rabbitmq", metadata: { queueName: "payments.refunds", mode: "QueueLength", value: "20" }, authenticationRef: { name: "payments-rabbitmq" } }] },
  },
}
/** Its values are sealed as they are typed: the YAML never has them in the clear. */
export const SealedSecret: Story = { args: { name: "sealed-secret", initialValues: { cluster: "edge-ap-south-1", namespace: "storefront", name: "checkout-keys" } } }
/** Each requirement's values are a list of plain strings in the manifest (`path: values[*]`). */
export const KarpenterNodePool: Story = { args: { name: "karpenter-node-pool", initialValues: { cluster: "prod-us-east-1", name: "batch", nodeClass: "default" } } }
export const SecretProviderClass: Story = { args: { name: "secret-provider-class", initialValues: { cluster: "staging-eu-west-1", namespace: "payments", name: "ledger" } } }
export const NewPage: Story = { args: { name: "page" } }
/** What is picked is read off another object's lists: the catalog's packages, then the channels of one, then the versions of one of those. */
export const InstallOperator: Story = { args: { name: "olm-subscription", initialValues: { cluster: "ocp-eu-central-1", namespace: "openshift-operators" } } }
/** A form in steps: Next checks the step's fields before the next opens; the last creates. */
export const Steps: Story = { args: { name: "postgres-cluster" } }
export const StepsCompact: Story = { args: { name: "postgres-cluster", layout: "compact" }, decorators: [(S) => <div className="max-w-md"><S /></div>] }
export const Compact: Story = { args: { name: "payments-preview", layout: "compact" }, decorators: [(S) => <div className="max-w-md"><S /></div>] }
export const Preview: Story = { args: { preview: true } }
export const Prefilled: Story = { args: { initialValues: { cluster: "staging-eu-west-1", namespace: "payments", name: "ledger-api", image: "ghcr.io/acme/ledger-api:0.1.0" } } }
export const DeniedForDeveloper: Story = { args: { initialValues: { cluster: "prod-eu-west-1", namespace: "payments", name: "ledger-api", image: "ghcr.io/acme/ledger-api:0.1.0" } }, parameters: { persona: "sam" } }

/** payments-staging was created by the Argo CD form. Name is locked (it places the object); saving applies the manifest, keeping fields the form doesn't manage. */
export const EditArgoCDApplication: Story = {
  render: () => <EditForm objRef={{ cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "applications", namespace: "argocd", name: "payments-staging" }} />,
}

/** Its destinations are a list whose items have no name of their own. */
export const EditArgoCDProject: Story = {
  render: () => <EditForm objRef={{ cluster: "mgmt-eu-west", group: "argoproj.io", version: "v1alpha1", resource: "appprojects", namespace: "argocd", name: "payments" }} />,
}

/** Its namespaces are read back from the manifest's list of names; no storage location is said, so none is picked. What its cron expression says, and its next run, are under the field (`format: cron`). */
export const EditVeleroSchedule: Story = {
  render: () => <EditForm objRef={{ cluster: "prod-eu-west-1", group: "velero.io", version: "v1", resource: "schedules", namespace: "velero", name: "payments" }} />,
}

const TEAM_FORM: Form = {
  apiVersion: "portal.kubernetic.com/v1alpha1",
  kind: "Form",
  metadata: { name: "team" },
  spec: {
    title: "Team",
    cluster: "{{values.cluster}}",
    fields: [
      { name: "cluster", label: "Cluster", type: "cluster", required: true },
      { name: "title", label: "Name", type: "text", required: true, autofocus: true },
    ],
    resources: [{ apiVersion: "v1", kind: "Namespace", metadata: { generateName: "team-", annotations: { "acme.io/team": "{{values.title}}" } } } as unknown as K8sObject],
  },
}

/** `metadata.generateName`: nobody names the object; the server does, `team-` and a suffix, shown once it is created. */
export const GeneratedName: Story = { render: () => <FormRunner form={TEAM_FORM} /> }

const TEAM_ID_FORM: Form = {
  ...TEAM_FORM,
  metadata: { name: "team-id" },
  spec: {
    ...TEAM_FORM.spec,
    fields: [
      { name: "cluster", label: "Cluster", type: "cluster", required: true },
      { name: "id", label: "Team ID", type: "text", generate: "uuid", help: "Names the team's namespace and is its acme.io/team-id label." },
      { name: "title", label: "Name", type: "text", required: true, autofocus: true },
    ],
    resources: [
      { apiVersion: "v1", kind: "Namespace", metadata: { name: "team-{{values.id}}", labels: { "acme.io/team-id": "{{values.id}}" }, annotations: { "acme.io/team": "{{values.title}}" } } },
    ],
  },
}

/** `generate: uuid`: the ID is made up when the form opens, shown and not typed, for the manifests to use in more than one place (here the name and a label), which a `generateName` can't be. */
export const GeneratedID: Story = { render: () => <FormRunner form={TEAM_ID_FORM} /> }
/** Its kind is the policy picked, and its parameters are YAML: each policy has its own. */
export const GatekeeperConstraint: Story = {
  args: { name: "gatekeeper-constraint", initialValues: { cluster: "edge-ap-south-1", kind: "K8sRequiredLabels", name: "pods-have-an-owner", parameters: "labels:\n  - key: owner\n" } },
}
/** Its strategy is YAML, on a step of its own: a canary's steps are of a dozen shapes. */
export const ArgoRolloutCanary: Story = { args: { name: "argo-rollout-canary", initialValues: { cluster: "prod-eu-west-1", namespace: "storefront", name: "wishlist", image: "ghcr.io/acme/wishlist:1.0.0" } } }
export const ArgoRolloutBlueGreen: Story = { args: { name: "argo-rollout-blue-green", initialValues: { cluster: "prod-eu-west-1", namespace: "payments", name: "refunds", image: "ghcr.io/acme/refunds:1.0.0", active: "refunds", preview: "refunds-preview" } } }
export const ArgoAnalysisTemplate: Story = { args: { name: "argo-analysis-template", initialValues: { cluster: "prod-eu-west-1", namespace: "storefront", name: "wishlist-quality" } } }
/** Its configuration is the collector's own, as YAML. */
export const OpenTelemetryCollector: Story = { args: { name: "opentelemetry-collector", initialValues: { namespace: "observability", name: "gateway-eu" } } }
export const OpenTelemetryInstrumentation: Story = { args: { name: "opentelemetry-instrumentation", initialValues: { namespace: "payments", endpoint: "http://gateway-collector.observability:4318" } } }
export const StrimziKafka: Story = { args: { name: "strimzi-kafka", initialValues: { cluster: "prod-eu-west-1", namespace: "streaming", name: "telemetry" } } }
export const StrimziTopic: Story = { args: { name: "strimzi-topic", initialValues: { cluster: "prod-eu-west-1", namespace: "streaming", kafka: "events", name: "refunds" } } }
export const StrimziUser: Story = { args: { name: "strimzi-user", initialValues: { cluster: "prod-eu-west-1", namespace: "streaming", kafka: "events", name: "refunds-api" } } }
export const LonghornRecurringJob: Story = { args: { name: "longhorn-recurring-job", initialValues: { cluster: "edge-ap-south-1", name: "hourly-snapshot", task: "snapshot", cron: "0 * * * *", retain: 24 } } }
export const LonghornBackupTarget: Story = { args: { name: "longhorn-backup-target", initialValues: { cluster: "edge-ap-south-1", name: "warehouse", url: "nfs://10.60.0.12:/backups" } } }
export const ClusterAPICluster: Story = { args: { name: "capi-cluster", initialValues: { cluster: "mgmt-eu-west", namespace: "workload-clusters", name: "store-madrid", class: "store", version: "v1.34.3", workers: [{ name: "tills", class: "till", replicas: 2 }] } } }
/** Its ranges are a list of plain values, checked as they are typed. */
export const KnativeService: Story = {
  args: { name: "knative-service", initialValues: { cluster: "staging-eu-west-1", namespace: "shop-events", name: "invoices", image: "ghcr.io/acme/invoices:1.0.0", maxScale: "5" } },
}
export const KnativeTrigger: Story = {
  args: { name: "knative-trigger", initialValues: { cluster: "staging-eu-west-1", namespace: "shop-events", name: "send-invoice", broker: "default", attributes: { type: "io.acme.order.paid" }, service: "receipts" } },
}
export const MetalLBAddressPool: Story = {
  args: { name: "metallb-address-pool", initialValues: { cluster: "edge-ap-south-1", name: "warehouse", addresses: [{ range: "192.168.50.10-192.168.50.20" }], namespaces: [{ name: "storefront" }], priority: 5 } },
}
/** The parameters are the ones its template declares, each with its own default and what it is for. */
export const ArgoWorkflow: Story = { args: { name: "argo-workflow", initialValues: { cluster: "staging-eu-west-1", namespace: "storefront", from: "Workflow template", template: "release" } } }
export const ArgoCronWorkflow: Story = { args: { name: "argo-cron-workflow", initialValues: { cluster: "staging-eu-west-1", namespace: "payments", name: "weekly-ledger", template: "reconcile-ledger", timezone: "Europe/Madrid" } } }
/** `itemsFrom`: its parameters and workspaces are the ones the pipeline declares, each with its own default. */
export const TektonPipelineRun: Story = { args: { name: "tekton-pipeline-run", initialValues: { cluster: "staging-eu-west-1", namespace: "storefront", pipeline: "storefront-build" } } }
