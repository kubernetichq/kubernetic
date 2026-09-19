import type { K8sObject, PrinterColumn } from "../../types"

function crd(
  group: string,
  version: string,
  kind: string,
  plural: string,
  scope: "Namespaced" | "Cluster",
  opts: { shortNames?: string[]; categories?: string[]; columns?: PrinterColumn[] } = {},
): K8sObject {
  return {
    apiVersion: "apiextensions.k8s.io/v1",
    kind: "CustomResourceDefinition",
    metadata: { name: `${plural}.${group}`, labels: { "app.kubernetes.io/part-of": group } },
    spec: {
      group,
      scope,
      names: { kind, plural, singular: kind.toLowerCase(), listKind: `${kind}List`, shortNames: opts.shortNames, categories: opts.categories },
      versions: [
        {
          name: version,
          served: true,
          storage: true,
          additionalPrinterColumns: opts.columns ?? [],
          schema: { openAPIV3Schema: { type: "object", "x-kubernetes-preserve-unknown-fields": true } },
        },
      ],
    },
    status: {
      conditions: [
        { type: "NamesAccepted", status: "True", reason: "NoConflicts" },
        { type: "Established", status: "True", reason: "InitialNamesAccepted" },
      ],
      acceptedNames: { kind, plural },
    },
  }
}

const age: PrinterColumn = { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" }

export const CERT_MANAGER_CRDS = [
  crd("cert-manager.io", "v1", "Certificate", "certificates", "Namespaced", {
    shortNames: ["cert", "certs"],
    categories: ["cert-manager"],
    columns: [
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
      { name: "Secret", type: "string", jsonPath: ".spec.secretName" },
      { name: "Issuer", type: "string", jsonPath: ".spec.issuerRef.name", priority: 1 },
      age,
    ],
  }),
  crd("cert-manager.io", "v1", "ClusterIssuer", "clusterissuers", "Cluster", {
    categories: ["cert-manager"],
    columns: [{ name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' }, age],
  }),
  crd("cert-manager.io", "v1", "Issuer", "issuers", "Namespaced", { categories: ["cert-manager"] }),
]

export const MONITORING_CRDS = [
  crd("monitoring.coreos.com", "v1", "ServiceMonitor", "servicemonitors", "Namespaced", { shortNames: ["smon"], categories: ["prometheus-operator"] }),
  crd("monitoring.coreos.com", "v1", "PrometheusRule", "prometheusrules", "Namespaced", { shortNames: ["promrule"], categories: ["prometheus-operator"] }),
]

export const ARGO_CRDS = [
  crd("argoproj.io", "v1alpha1", "Application", "applications", "Namespaced", {
    shortNames: ["app", "apps"],
    categories: ["argocd"],
    columns: [
      { name: "Sync Status", type: "string", jsonPath: ".status.sync.status" },
      { name: "Health Status", type: "string", jsonPath: ".status.health.status" },
      { name: "Revision", type: "string", jsonPath: ".status.sync.revision", priority: 10 },
    ],
  }),
  crd("argoproj.io", "v1alpha1", "AppProject", "appprojects", "Namespaced", { shortNames: ["appproj"], categories: ["argocd"] }),
]

export const IDP_CRDS = [
  crd("idp.kubernetic.io", "v1alpha1", "Cluster", "clusters", "Cluster", {
    categories: ["idp"],
    columns: [
      { name: "Environment", type: "string", jsonPath: ".spec.environment" },
      { name: "Provider", type: "string", jsonPath: ".spec.provider" },
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      age,
    ],
  }),
  crd("idp.kubernetic.io", "v1alpha1", "Page", "pages", "Cluster", {
    categories: ["idp"],
    columns: [
      { name: "Title", type: "string", jsonPath: ".spec.title" },
      { name: "Section", type: "string", jsonPath: ".spec.navigation.section" },
      age,
    ],
  }),
  crd("idp.kubernetic.io", "v1alpha1", "ResourceView", "resourceviews", "Cluster", {
    categories: ["idp"],
    columns: [
      { name: "Group", type: "string", jsonPath: ".spec.target.group" },
      { name: "Resource", type: "string", jsonPath: ".spec.target.resource" },
    ],
  }),
  crd("idp.kubernetic.io", "v1alpha1", "ResourceForm", "resourceforms", "Cluster", {
    categories: ["idp"],
    columns: [{ name: "Title", type: "string", jsonPath: ".spec.title" }],
  }),
  crd("idp.kubernetic.io", "v1alpha1", "AccessPolicy", "accesspolicies", "Cluster", {
    categories: ["idp"],
    shortNames: ["ap"],
  }),
  crd("idp.kubernetic.io", "v1alpha1", "Theme", "themes", "Cluster", {
    categories: ["idp"],
    columns: [
      { name: "Display Name", type: "string", jsonPath: ".spec.displayName" },
      { name: "Preset", type: "string", jsonPath: ".spec.preset" },
      { name: "Default", type: "boolean", jsonPath: ".spec.default" },
    ],
  }),
]
