import type { K8sObject, PrinterColumn } from "../../types"
import { OLM_OWNED } from "./olm"

export function crd(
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
    metadata: { name: `${plural}.${group}`, labels: { "app.kubernetes.io/part-of": opts.categories?.includes("fluxcd") ? "flux" : group } },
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
      storedVersions: [version],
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
  crd("cert-manager.io", "v1", "CertificateRequest", "certificaterequests", "Namespaced", {
    shortNames: ["cr", "crs"],
    categories: ["cert-manager"],
    columns: [
      { name: "Approved", type: "string", jsonPath: '.status.conditions[?(@.type=="Approved")].status' },
      { name: "Denied", type: "string", jsonPath: '.status.conditions[?(@.type=="Denied")].status' },
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
      { name: "Issuer", type: "string", jsonPath: ".spec.issuerRef.name" },
      { name: "Requester", type: "string", jsonPath: ".spec.username" },
      { name: "Status", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].message', priority: 1 },
      age,
    ],
  }),
  crd("cert-manager.io", "v1", "ClusterIssuer", "clusterissuers", "Cluster", {
    shortNames: ["ciss"],
    categories: ["cert-manager"],
    columns: [
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
      { name: "Status", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].message', priority: 1 },
      age,
    ],
  }),
  crd("cert-manager.io", "v1", "Issuer", "issuers", "Namespaced", {
    shortNames: ["iss"],
    categories: ["cert-manager"],
    columns: [
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
      { name: "Status", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].message', priority: 1 },
      age,
    ],
  }),
  crd("acme.cert-manager.io", "v1", "Order", "orders", "Namespaced", {
    categories: ["cert-manager", "cert-manager-acme"],
    columns: [
      { name: "State", type: "string", jsonPath: ".status.state" },
      { name: "Issuer", type: "string", jsonPath: ".spec.issuerRef.name", priority: 1 },
      { name: "Reason", type: "string", jsonPath: ".status.reason", priority: 1 },
      age,
    ],
  }),
  crd("acme.cert-manager.io", "v1", "Challenge", "challenges", "Namespaced", {
    categories: ["cert-manager", "cert-manager-acme"],
    columns: [
      { name: "State", type: "string", jsonPath: ".status.state" },
      { name: "Domain", type: "string", jsonPath: ".spec.dnsName" },
      { name: "Reason", type: "string", jsonPath: ".status.reason", priority: 1 },
      age,
    ],
  }),
]

const promServer: PrinterColumn[] = [
  { name: "Version", type: "string", jsonPath: ".spec.version" },
  { name: "Desired", type: "integer", jsonPath: ".spec.replicas" },
  { name: "Ready", type: "integer", jsonPath: ".status.availableReplicas" },
  { name: "Reconciled", type: "string", jsonPath: ".status.conditions[?(@.type == 'Reconciled')].status" },
  { name: "Available", type: "string", jsonPath: ".status.conditions[?(@.type == 'Available')].status" },
  age,
  { name: "Paused", type: "boolean", jsonPath: ".status.paused", priority: 1 },
]
const grafanaSynced: PrinterColumn[] = [{ name: "Last resync", type: "date", jsonPath: ".status.lastResync" }, age]

/** Prometheus Operator and grafana-operator, which run together in `monitoring`. */
export const MONITORING_CRDS = [
  crd("monitoring.coreos.com", "v1", "Prometheus", "prometheuses", "Namespaced", { shortNames: ["prom"], categories: ["prometheus-operator"], columns: promServer }),
  crd("monitoring.coreos.com", "v1", "Alertmanager", "alertmanagers", "Namespaced", { shortNames: ["am"], categories: ["prometheus-operator"], columns: promServer }),
  crd("monitoring.coreos.com", "v1", "ServiceMonitor", "servicemonitors", "Namespaced", { shortNames: ["smon"], categories: ["prometheus-operator"] }),
  crd("monitoring.coreos.com", "v1", "PodMonitor", "podmonitors", "Namespaced", { shortNames: ["pmon"], categories: ["prometheus-operator"] }),
  crd("monitoring.coreos.com", "v1", "PrometheusRule", "prometheusrules", "Namespaced", { shortNames: ["promrule"], categories: ["prometheus-operator"] }),
  crd("monitoring.coreos.com", "v1alpha1", "AlertmanagerConfig", "alertmanagerconfigs", "Namespaced", { shortNames: ["amcfg"], categories: ["prometheus-operator"] }),
  crd("grafana.integreatly.org", "v1beta1", "Grafana", "grafanas", "Namespaced", {
    columns: [
      { name: "Version", type: "string", jsonPath: ".status.version" },
      { name: "Stage", type: "string", jsonPath: ".status.stage" },
      { name: "Stage status", type: "string", jsonPath: ".status.stageStatus" },
      age,
    ],
  }),
  crd("grafana.integreatly.org", "v1beta1", "GrafanaDashboard", "grafanadashboards", "Namespaced", { columns: grafanaSynced }),
  crd("grafana.integreatly.org", "v1beta1", "GrafanaDatasource", "grafanadatasources", "Namespaced", { columns: grafanaSynced }),
  crd("grafana.integreatly.org", "v1beta1", "GrafanaFolder", "grafanafolders", "Namespaced", { columns: grafanaSynced }),
  crd("grafana.integreatly.org", "v1beta1", "GrafanaAlertRuleGroup", "grafanaalertrulegroups", "Namespaced", { columns: grafanaSynced }),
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
  crd("argoproj.io", "v1alpha1", "ApplicationSet", "applicationsets", "Namespaced", { shortNames: ["appset", "appsets"], categories: ["argocd"] }),
  crd("argoproj.io", "v1alpha1", "AppProject", "appprojects", "Namespaced", { shortNames: ["appproj"], categories: ["argocd"] }),
]

const analysisColumns: PrinterColumn[] = [{ name: "Status", type: "string", jsonPath: ".status.phase" }, age]
/** Argo Rollouts', in Argo CD's group. */
export const ROLLOUTS_CRDS = [
  crd("argoproj.io", "v1alpha1", "Rollout", "rollouts", "Namespaced", {
    shortNames: ["ro"],
    columns: [
      { name: "Desired", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Current", type: "integer", jsonPath: ".status.replicas" },
      { name: "Up-to-date", type: "integer", jsonPath: ".status.updatedReplicas" },
      { name: "Available", type: "integer", jsonPath: ".status.availableReplicas" },
      age,
    ],
  }),
  crd("argoproj.io", "v1alpha1", "AnalysisRun", "analysisruns", "Namespaced", { shortNames: ["ar"], columns: analysisColumns }),
  crd("argoproj.io", "v1alpha1", "AnalysisTemplate", "analysistemplates", "Namespaced", { shortNames: ["at"], columns: [age] }),
  crd("argoproj.io", "v1alpha1", "ClusterAnalysisTemplate", "clusteranalysistemplates", "Cluster", { shortNames: ["cat"], columns: [age] }),
  crd("argoproj.io", "v1alpha1", "Experiment", "experiments", "Namespaced", { shortNames: ["exp"], columns: analysisColumns }),
]

/** Argo Workflows', in the same group: its Workflow's Age is since it started. */
export const ARGO_WORKFLOWS_CRDS = [
  crd("argoproj.io", "v1alpha1", "Workflow", "workflows", "Namespaced", {
    shortNames: ["wf"],
    columns: [
      { name: "Status", type: "string", jsonPath: ".status.phase" },
      { name: "Age", type: "date", jsonPath: ".status.startedAt" },
      { name: "Message", type: "string", jsonPath: ".status.message" },
    ],
  }),
  crd("argoproj.io", "v1alpha1", "CronWorkflow", "cronworkflows", "Namespaced", { shortNames: ["cwf", "cronwf"] }),
  crd("argoproj.io", "v1alpha1", "WorkflowTemplate", "workflowtemplates", "Namespaced", { shortNames: ["wftmpl"] }),
  crd("argoproj.io", "v1alpha1", "ClusterWorkflowTemplate", "clusterworkflowtemplates", "Cluster", { shortNames: ["clusterwftmpl", "cwft"] }),
  crd("argoproj.io", "v1alpha1", "WorkflowEventBinding", "workfloweventbindings", "Namespaced", { shortNames: ["wfeb"] }),
]

const tektonRun: PrinterColumn[] = [
  { name: "Succeeded", type: "string", jsonPath: '.status.conditions[?(@.type=="Succeeded")].status' },
  { name: "Reason", type: "string", jsonPath: '.status.conditions[?(@.type=="Succeeded")].reason' },
  { name: "StartTime", type: "date", jsonPath: ".status.startTime" },
  { name: "CompletionTime", type: "date", jsonPath: ".status.completionTime" },
]
export const TEKTON_CRDS = [
  crd("tekton.dev", "v1", "Pipeline", "pipelines", "Namespaced", { categories: ["tekton", "tekton-pipelines"] }),
  crd("tekton.dev", "v1", "PipelineRun", "pipelineruns", "Namespaced", { shortNames: ["pr", "prs"], categories: ["tekton", "tekton-pipelines"], columns: tektonRun }),
  crd("tekton.dev", "v1", "Task", "tasks", "Namespaced", { categories: ["tekton", "tekton-pipelines"] }),
  crd("tekton.dev", "v1", "TaskRun", "taskruns", "Namespaced", { shortNames: ["tr", "trs"], categories: ["tekton", "tekton-pipelines"], columns: tektonRun }),
]

const fluxReady: PrinterColumn[] = [
  { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
  { name: "Status", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].message', priority: 10 },
]

/** Flux's source, kustomize, helm and notification controllers. */
export const FLUX_CRDS = [
  crd("source.toolkit.fluxcd.io", "v1", "GitRepository", "gitrepositories", "Namespaced", {
    shortNames: ["gitrepo"],
    categories: ["fluxcd"],
    columns: [{ name: "URL", type: "string", jsonPath: ".spec.url" }, age, ...fluxReady],
  }),
  crd("source.toolkit.fluxcd.io", "v1", "OCIRepository", "ocirepositories", "Namespaced", {
    shortNames: ["ocirepo"],
    categories: ["fluxcd"],
    columns: [{ name: "URL", type: "string", jsonPath: ".spec.url" }, ...fluxReady, age],
  }),
  crd("source.toolkit.fluxcd.io", "v1", "HelmRepository", "helmrepositories", "Namespaced", {
    shortNames: ["helmrepo"],
    categories: ["fluxcd"],
    columns: [{ name: "URL", type: "string", jsonPath: ".spec.url" }, age, ...fluxReady],
  }),
  crd("source.toolkit.fluxcd.io", "v1", "HelmChart", "helmcharts", "Namespaced", {
    shortNames: ["hc"],
    categories: ["fluxcd"],
    columns: [
      { name: "Chart", type: "string", jsonPath: ".spec.chart" },
      { name: "Version", type: "string", jsonPath: ".spec.version" },
      { name: "Source Kind", type: "string", jsonPath: ".spec.sourceRef.kind" },
      { name: "Source Name", type: "string", jsonPath: ".spec.sourceRef.name" },
      age,
      ...fluxReady,
    ],
  }),
  crd("source.toolkit.fluxcd.io", "v1", "Bucket", "buckets", "Namespaced", {
    categories: ["fluxcd"],
    columns: [{ name: "Endpoint", type: "string", jsonPath: ".spec.endpoint" }, age, ...fluxReady],
  }),
  crd("source.toolkit.fluxcd.io", "v1", "ExternalArtifact", "externalartifacts", "Namespaced", {
    categories: ["fluxcd"],
    columns: [age, ...fluxReady, { name: "Source", type: "string", jsonPath: ".spec.sourceRef.name" }],
  }),
  crd("kustomize.toolkit.fluxcd.io", "v1", "Kustomization", "kustomizations", "Namespaced", {
    shortNames: ["ks"],
    categories: ["fluxcd"],
    columns: [age, ...fluxReady],
  }),
  crd("helm.toolkit.fluxcd.io", "v2", "HelmRelease", "helmreleases", "Namespaced", {
    shortNames: ["hr"],
    categories: ["fluxcd"],
    columns: [age, ...fluxReady],
  }),
  crd("notification.toolkit.fluxcd.io", "v1", "Provider", "providers", "Namespaced", { categories: ["fluxcd"], columns: [age] }),
  crd("notification.toolkit.fluxcd.io", "v1", "Alert", "alerts", "Namespaced", { categories: ["fluxcd"], columns: [age] }),
  crd("notification.toolkit.fluxcd.io", "v1", "Receiver", "receivers", "Namespaced", { categories: ["fluxcd"], columns: [age, ...fluxReady] }),
  // Image automation: the image reflector and automation controllers.
  crd("image.toolkit.fluxcd.io", "v1", "ImageRepository", "imagerepositories", "Namespaced", {
    shortNames: ["imgrepo", "imagerepo"],
    categories: ["fluxcd"],
    columns: [{ name: "Image", type: "string", jsonPath: ".spec.image" }, ...fluxReady, { name: "Last scan", type: "date", jsonPath: ".status.lastScanResult.scanTime" }, age],
  }),
  crd("image.toolkit.fluxcd.io", "v1", "ImagePolicy", "imagepolicies", "Namespaced", {
    shortNames: ["imgpol", "imagepol"],
    categories: ["fluxcd"],
    columns: [{ name: "Image", type: "string", jsonPath: ".status.latestRef.name" }, { name: "Tag", type: "string", jsonPath: ".status.latestRef.tag" }, ...fluxReady, age],
  }),
  crd("image.toolkit.fluxcd.io", "v1", "ImageUpdateAutomation", "imageupdateautomations", "Namespaced", {
    shortNames: ["iua", "imgupd", "imgauto"],
    categories: ["fluxcd"],
    columns: [{ name: "Last run", type: "date", jsonPath: ".status.lastAutomationRunTime" }, ...fluxReady, age],
  }),
]

/** source-watcher, Flux's optional controller that composes sources into ExternalArtifacts. */
export const SOURCE_WATCHER_CRDS = [
  crd("source.extensions.fluxcd.io", "v1beta1", "ArtifactGenerator", "artifactgenerators", "Namespaced", {
    categories: ["fluxcd"],
    columns: [age, ...fluxReady],
  }),
]

const gwAccepted: PrinterColumn = { name: "Accepted", type: "string", jsonPath: '.status.parents[0].conditions[?(@.type=="Accepted")].status' }

/** Gateway API, and Envoy Gateway's policies on top of it. */
export const GATEWAY_CRDS = [
  crd("gateway.networking.k8s.io", "v1", "GatewayClass", "gatewayclasses", "Cluster", {
    shortNames: ["gc"],
    categories: ["gateway-api"],
    columns: [
      { name: "Controller", type: "string", jsonPath: ".spec.controllerName" },
      { name: "Accepted", type: "string", jsonPath: '.status.conditions[?(@.type=="Accepted")].status' },
      age,
    ],
  }),
  crd("gateway.networking.k8s.io", "v1", "Gateway", "gateways", "Namespaced", {
    shortNames: ["gtw"],
    categories: ["gateway-api"],
    columns: [
      { name: "Class", type: "string", jsonPath: ".spec.gatewayClassName" },
      { name: "Address", type: "string", jsonPath: ".status.addresses[*].value" },
      { name: "Programmed", type: "string", jsonPath: '.status.conditions[?(@.type=="Programmed")].status' },
      age,
    ],
  }),
  crd("gateway.networking.k8s.io", "v1", "HTTPRoute", "httproutes", "Namespaced", {
    categories: ["gateway-api"],
    columns: [{ name: "Hostnames", type: "string", jsonPath: ".spec.hostnames" }, gwAccepted, age],
  }),
  crd("gateway.networking.k8s.io", "v1", "TLSRoute", "tlsroutes", "Namespaced", {
    categories: ["gateway-api"],
    columns: [{ name: "Hostnames", type: "string", jsonPath: ".spec.hostnames" }, gwAccepted, age],
  }),
  crd("gateway.envoyproxy.io", "v1alpha1", "SecurityPolicy", "securitypolicies", "Namespaced", { shortNames: ["sp"], categories: ["envoy-gateway"], columns: [age] }),
  crd("gateway.envoyproxy.io", "v1alpha1", "BackendTrafficPolicy", "backendtrafficpolicies", "Namespaced", { shortNames: ["btp"], categories: ["envoy-gateway"], columns: [age] }),
  crd("gateway.envoyproxy.io", "v1alpha1", "ClientTrafficPolicy", "clienttrafficpolicies", "Namespaced", { shortNames: ["ctp"], categories: ["envoy-gateway"], columns: [age] }),
]

/** Traefik's own routing. Its CRDs print no columns: `kubectl get` shows a name and an age. */
export const TRAEFIK_CRDS = (
  [
    ["IngressRoute", "ingressroutes"],
    ["IngressRouteTCP", "ingressroutetcps"],
    ["IngressRouteUDP", "ingressrouteudps"],
    ["Middleware", "middlewares"],
    ["MiddlewareTCP", "middlewaretcps"],
    ["TraefikService", "traefikservices"],
    ["TLSOption", "tlsoptions"],
    ["TLSStore", "tlsstores"],
    ["ServersTransport", "serverstransports"],
    ["ServersTransportTCP", "serverstransporttcps"],
  ] as const
).map(([kind, plural]) => crd("traefik.io", "v1alpha1", kind, plural, "Namespaced", { categories: ["traefik"] }))

/** What Velero prints of each volume its node agents copy, whichever way. */
const VELERO_COPY = {
  columns: [
    { name: "Status", type: "string", jsonPath: ".status.phase" },
    { name: "Started", type: "date", jsonPath: ".status.startTimestamp" },
    { name: "Bytes Done", type: "integer", jsonPath: ".status.progress.bytesDone" },
    { name: "Total Bytes", type: "integer", jsonPath: ".status.progress.totalBytes" },
    { name: "Storage Location", type: "string", jsonPath: ".spec.backupStorageLocation" },
    age,
    { name: "Node", type: "string", jsonPath: ".status.node" },
  ],
}

/** Velero's: it prints only a name and an age for what it keeps in object storage. */
export const VELERO_CRDS = [
  crd("velero.io", "v1", "Backup", "backups", "Namespaced"),
  crd("velero.io", "v1", "Restore", "restores", "Namespaced"),
  crd("velero.io", "v1", "Schedule", "schedules", "Namespaced", {
    columns: [
      { name: "Status", type: "string", jsonPath: ".status.phase" },
      { name: "Schedule", type: "string", jsonPath: ".spec.schedule" },
      { name: "LastBackup", type: "date", jsonPath: ".status.lastBackup" },
      age,
      { name: "Paused", type: "boolean", jsonPath: ".spec.paused" },
    ],
  }),
  crd("velero.io", "v1", "BackupStorageLocation", "backupstoragelocations", "Namespaced", {
    shortNames: ["bsl"],
    columns: [
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      { name: "Last Validated", type: "date", jsonPath: ".status.lastValidationTime" },
      age,
      { name: "Default", type: "boolean", jsonPath: ".spec.default" },
    ],
  }),
  crd("velero.io", "v1", "VolumeSnapshotLocation", "volumesnapshotlocations", "Namespaced", { shortNames: ["vsl"] }),
  crd("velero.io", "v1", "DeleteBackupRequest", "deletebackuprequests", "Namespaced", {
    columns: [
      { name: "BackupName", type: "string", jsonPath: ".spec.backupName" },
      { name: "Status", type: "string", jsonPath: ".status.phase" },
    ],
  }),
  crd("velero.io", "v1", "DownloadRequest", "downloadrequests", "Namespaced"),
  crd("velero.io", "v1", "PodVolumeBackup", "podvolumebackups", "Namespaced", VELERO_COPY),
  crd("velero.io", "v1", "PodVolumeRestore", "podvolumerestores", "Namespaced", VELERO_COPY),
  crd("velero.io", "v2alpha1", "DataUpload", "datauploads", "Namespaced", VELERO_COPY),
  crd("velero.io", "v2alpha1", "DataDownload", "datadownloads", "Namespaced", VELERO_COPY),
  crd("velero.io", "v1", "BackupRepository", "backuprepositories", "Namespaced", {
    columns: [age, { name: "Repository Type", type: "string", jsonPath: ".spec.repositoryType" }],
  }),
]

/** The CSI external-snapshotter's types, which GKE, AKS and EKS's add-on install, whatever the CSI driver. */
export const SNAPSHOT_CRDS = [
  crd("snapshot.storage.k8s.io", "v1", "VolumeSnapshot", "volumesnapshots", "Namespaced", {
    shortNames: ["vs"],
    columns: [
      { name: "ReadyToUse", type: "boolean", jsonPath: ".status.readyToUse" },
      { name: "SourcePVC", type: "string", jsonPath: ".spec.source.persistentVolumeClaimName" },
      { name: "SourceSnapshotContent", type: "string", jsonPath: ".spec.source.volumeSnapshotContentName" },
      { name: "RestoreSize", type: "string", jsonPath: ".status.restoreSize" },
      { name: "SnapshotClass", type: "string", jsonPath: ".spec.volumeSnapshotClassName" },
      { name: "SnapshotContent", type: "string", jsonPath: ".status.boundVolumeSnapshotContentName" },
      { name: "CreationTime", type: "date", jsonPath: ".status.creationTime" },
      age,
    ],
  }),
  crd("snapshot.storage.k8s.io", "v1", "VolumeSnapshotContent", "volumesnapshotcontents", "Cluster", {
    shortNames: ["vsc", "vscs"],
    columns: [
      { name: "ReadyToUse", type: "boolean", jsonPath: ".status.readyToUse" },
      { name: "RestoreSize", type: "integer", jsonPath: ".status.restoreSize" },
      { name: "DeletionPolicy", type: "string", jsonPath: ".spec.deletionPolicy" },
      { name: "Driver", type: "string", jsonPath: ".spec.driver" },
      { name: "VolumeSnapshotClass", type: "string", jsonPath: ".spec.volumeSnapshotClassName" },
      { name: "VolumeSnapshot", type: "string", jsonPath: ".spec.volumeSnapshotRef.name" },
      { name: "VolumeSnapshotNamespace", type: "string", jsonPath: ".spec.volumeSnapshotRef.namespace" },
      age,
    ],
  }),
  crd("snapshot.storage.k8s.io", "v1", "VolumeSnapshotClass", "volumesnapshotclasses", "Cluster", {
    shortNames: ["vsclass", "vsclasses"],
    columns: [
      { name: "Driver", type: "string", jsonPath: ".driver" },
      { name: "DeletionPolicy", type: "string", jsonPath: ".deletionPolicy" },
      age,
    ],
  }),
]

/** The Vertical Pod Autoscaler's, which every GKE cluster serves. */
export const VPA_CRDS = [
  crd("autoscaling.k8s.io", "v1", "VerticalPodAutoscaler", "verticalpodautoscalers", "Namespaced", {
    shortNames: ["vpa"],
    columns: [
      { name: "Mode", type: "string", jsonPath: ".spec.updatePolicy.updateMode" },
      { name: "CPU", type: "string", jsonPath: ".status.recommendation.containerRecommendations[0].target.cpu" },
      { name: "Mem", type: "string", jsonPath: ".status.recommendation.containerRecommendations[0].target.memory" },
      { name: "Provided", type: "string", jsonPath: ".status.conditions[?(@.type=='RecommendationProvided')].status" },
      age,
    ],
  }),
  crd("autoscaling.k8s.io", "v1", "VerticalPodAutoscalerCheckpoint", "verticalpodautoscalercheckpoints", "Namespaced", { shortNames: ["vpacheckpoint"] }),
]

const kedaCondition = (name: string): PrinterColumn => ({ name, type: "string", jsonPath: `.status.conditions[?(@.type=="${name}")].status` })
const triggerAuthColumns: PrinterColumn[] = [
  { name: "PodIdentity", type: "string", jsonPath: ".spec.podIdentity.provider" },
  { name: "Secret", type: "string", jsonPath: ".spec.secretTargetRef[*].name" },
  { name: "Env", type: "string", jsonPath: ".spec.env[*].name" },
  { name: "VaultAddress", type: "string", jsonPath: ".spec.hashiCorpVault.address" },
]
const authUsers: PrinterColumn[] = [
  { name: "ScaledObjects", type: "string", jsonPath: ".status.scaledobjects", priority: 1 },
  { name: "ScaledJobs", type: "string", jsonPath: ".status.scaledjobs", priority: 1 },
]

/** KEDA's, from its own manifests: autoscaling, and the events it emits. */
export const KEDA_CRDS = [
  crd("keda.sh", "v1alpha1", "ScaledObject", "scaledobjects", "Namespaced", {
    shortNames: ["so"],
    columns: [
      { name: "ScaleTargetKind", type: "string", jsonPath: ".status.scaleTargetKind" },
      { name: "ScaleTargetName", type: "string", jsonPath: ".spec.scaleTargetRef.name" },
      { name: "Min", type: "integer", jsonPath: ".spec.minReplicaCount" },
      { name: "Max", type: "integer", jsonPath: ".spec.maxReplicaCount" },
      kedaCondition("Ready"),
      kedaCondition("Active"),
      kedaCondition("Fallback"),
      kedaCondition("Paused"),
      { name: "Triggers", type: "string", jsonPath: ".status.triggersTypes" },
      { name: "Authentications", type: "string", jsonPath: ".status.authenticationsTypes" },
      age,
    ],
  }),
  crd("keda.sh", "v1alpha1", "ScaledJob", "scaledjobs", "Namespaced", {
    shortNames: ["sj"],
    columns: [
      { name: "Min", type: "integer", jsonPath: ".spec.minReplicaCount" },
      { name: "Max", type: "integer", jsonPath: ".spec.maxReplicaCount" },
      kedaCondition("Ready"),
      kedaCondition("Active"),
      kedaCondition("Paused"),
      { name: "Triggers", type: "string", jsonPath: ".status.triggersTypes" },
      { name: "Authentications", type: "string", jsonPath: ".status.authenticationsTypes" },
      age,
    ],
  }),
  crd("keda.sh", "v1alpha1", "TriggerAuthentication", "triggerauthentications", "Namespaced", { shortNames: ["ta", "triggerauth"], columns: [...triggerAuthColumns, ...authUsers] }),
  crd("keda.sh", "v1alpha1", "ClusterTriggerAuthentication", "clustertriggerauthentications", "Cluster", {
    shortNames: ["cta", "clustertriggerauth"],
    columns: [...triggerAuthColumns, { name: "FilePath", type: "string", jsonPath: ".spec.filePath" }, ...authUsers],
  }),
  crd("eventing.keda.sh", "v1alpha1", "CloudEventSource", "cloudeventsources", "Namespaced", { columns: [kedaCondition("Active")] }),
  crd("eventing.keda.sh", "v1alpha1", "ClusterCloudEventSource", "clustercloudeventsources", "Cluster", { columns: [kedaCondition("Active")] }),
]

/** KEDA's HTTP add-on, a chart and a release of its own. */
export const KEDA_HTTP_CRDS = [
  crd("http.keda.sh", "v1alpha1", "HTTPScaledObject", "httpscaledobjects", "Namespaced", {
    shortNames: ["httpso"],
    columns: [
      { name: "TargetWorkload", type: "string", jsonPath: ".status.targetWorkload" },
      { name: "TargetService", type: "string", jsonPath: ".status.targetService" },
      { name: "MinReplicas", type: "integer", jsonPath: ".spec.replicas.min" },
      { name: "MaxReplicas", type: "integer", jsonPath: ".spec.replicas.max" },
      age,
      kedaCondition("Ready"),
    ],
  }),
  crd("http.keda.sh", "v1beta1", "InterceptorRoute", "interceptorroutes", "Namespaced", {
    columns: [{ name: "TargetService", type: "string", jsonPath: ".spec.target.service" }, kedaCondition("Ready"), age],
  }),
]

/**
 * Calico's API (`projectcalico.org/v3`, which the Tigera operator's calico-apiserver
 * serves) and the operator's own status. The API server prints a name and an age.
 */
export const CALICO_CRDS = [
  ...(
    [
      ["NetworkPolicy", "networkpolicies", "Namespaced"],
      ["GlobalNetworkPolicy", "globalnetworkpolicies", "Cluster"],
      ["StagedNetworkPolicy", "stagednetworkpolicies", "Namespaced"],
      ["Tier", "tiers", "Cluster"],
      ["NetworkSet", "networksets", "Namespaced"],
      ["GlobalNetworkSet", "globalnetworksets", "Cluster"],
      ["IPPool", "ippools", "Cluster"],
      ["BGPPeer", "bgppeers", "Cluster"],
      ["BGPConfiguration", "bgpconfigurations", "Cluster"],
      ["HostEndpoint", "hostendpoints", "Cluster"],
      ["FelixConfiguration", "felixconfigurations", "Cluster"],
    ] as const
  ).map(([kind, plural, scope]) => crd("projectcalico.org", "v3", kind, plural, scope, { categories: ["calico"], columns: [age] })),
  crd("operator.tigera.io", "v1", "Installation", "installations", "Cluster", { columns: [age] }),
  crd("operator.tigera.io", "v1", "TigeraStatus", "tigerastatuses", "Cluster", {
    columns: [
      { name: "Available", type: "string", jsonPath: ".status.conditions[?(@.type=='Available')].status" },
      { name: "Progressing", type: "string", jsonPath: ".status.conditions[?(@.type=='Progressing')].status" },
      { name: "Degraded", type: "string", jsonPath: ".status.conditions[?(@.type=='Degraded')].status" },
      { name: "Since", type: "date", jsonPath: ".status.conditions[?(@.type=='Available')].lastTransitionTime" },
    ],
  }),
]

const ciliumValid: PrinterColumn[] = [age, { name: "Valid", type: "string", jsonPath: ".status.conditions[?(@.type=='Valid')].status" }]

/** Cilium's, as 1.18 installs them. */
export const CILIUM_CRDS = [
  crd("cilium.io", "v2", "CiliumNetworkPolicy", "ciliumnetworkpolicies", "Namespaced", { shortNames: ["cnp", "ciliumnp"], categories: ["cilium", "ciliumpolicy"], columns: ciliumValid }),
  crd("cilium.io", "v2", "CiliumClusterwideNetworkPolicy", "ciliumclusterwidenetworkpolicies", "Cluster", { shortNames: ["ccnp"], categories: ["cilium", "ciliumpolicy"], columns: ciliumValid }),
  crd("cilium.io", "v2", "CiliumEndpoint", "ciliumendpoints", "Namespaced", {
    shortNames: ["cep", "ciliumep"],
    categories: ["cilium"],
    columns: [
      { name: "Security Identity", type: "integer", jsonPath: ".status.identity.id" },
      { name: "Endpoint State", type: "string", jsonPath: ".status.state" },
      { name: "IPv4", type: "string", jsonPath: ".status.networking.addressing[0].ipv4" },
      { name: "IPv6", type: "string", jsonPath: ".status.networking.addressing[0].ipv6" },
    ],
  }),
  crd("cilium.io", "v2", "CiliumNode", "ciliumnodes", "Cluster", {
    shortNames: ["cn", "ciliumn"],
    categories: ["cilium"],
    columns: [
      { name: "CiliumInternalIP", type: "string", jsonPath: ".spec.addresses[?(@.type==\"CiliumInternalIP\")].ip" },
      { name: "InternalIP", type: "string", jsonPath: ".spec.addresses[?(@.type==\"InternalIP\")].ip" },
      age,
    ],
  }),
  crd("cilium.io", "v2", "CiliumIdentity", "ciliumidentities", "Cluster", {
    shortNames: ["ciliumid"],
    categories: ["cilium"],
    columns: [{ name: "Namespace", type: "string", jsonPath: ".metadata.labels.io\\.kubernetes\\.pod\\.namespace" }, age],
  }),
  crd("cilium.io", "v2", "CiliumLoadBalancerIPPool", "ciliumloadbalancerippools", "Cluster", {
    shortNames: ["ippools", "ippool", "lbippool", "lbippools"],
    categories: ["cilium"],
    columns: [
      { name: "Disabled", type: "boolean", jsonPath: ".spec.disabled" },
      { name: "Conflicting", type: "string", jsonPath: ".status.conditions[?(@.type==\"cilium.io/PoolConflict\")].status" },
      { name: "IPs Available", type: "string", jsonPath: ".status.conditions[?(@.type==\"cilium.io/IPsAvailable\")].message" },
      age,
    ],
  }),
]

/** Istio's networking, security and telemetry APIs, all `v1` since Istio 1.22. */
export const ISTIO_CRDS = [
  crd("networking.istio.io", "v1", "VirtualService", "virtualservices", "Namespaced", {
    shortNames: ["vs"],
    categories: ["istio-io", "networking-istio-io"],
    columns: [
      { name: "Gateways", type: "string", jsonPath: ".spec.gateways" },
      { name: "Hosts", type: "string", jsonPath: ".spec.hosts" },
      age,
    ],
  }),
  crd("networking.istio.io", "v1", "DestinationRule", "destinationrules", "Namespaced", {
    shortNames: ["dr"],
    categories: ["istio-io", "networking-istio-io"],
    columns: [{ name: "Host", type: "string", jsonPath: ".spec.host" }, age],
  }),
  crd("networking.istio.io", "v1", "Gateway", "gateways", "Namespaced", { shortNames: ["gw"], categories: ["istio-io", "networking-istio-io"], columns: [age] }),
  crd("networking.istio.io", "v1", "ServiceEntry", "serviceentries", "Namespaced", {
    shortNames: ["se"],
    categories: ["istio-io", "networking-istio-io"],
    columns: [
      { name: "Hosts", type: "string", jsonPath: ".spec.hosts" },
      { name: "Location", type: "string", jsonPath: ".spec.location" },
      { name: "Resolution", type: "string", jsonPath: ".spec.resolution" },
      age,
    ],
  }),
  crd("networking.istio.io", "v1", "Sidecar", "sidecars", "Namespaced", { categories: ["istio-io", "networking-istio-io"], columns: [age] }),
  crd("security.istio.io", "v1", "PeerAuthentication", "peerauthentications", "Namespaced", {
    shortNames: ["pa"],
    categories: ["istio-io", "security-istio-io"],
    columns: [{ name: "Mode", type: "string", jsonPath: ".spec.mtls.mode" }, age],
  }),
  crd("security.istio.io", "v1", "AuthorizationPolicy", "authorizationpolicies", "Namespaced", {
    shortNames: ["ap"],
    categories: ["istio-io", "security-istio-io"],
    columns: [{ name: "Action", type: "string", jsonPath: ".spec.action" }, age],
  }),
  crd("security.istio.io", "v1", "RequestAuthentication", "requestauthentications", "Namespaced", { shortNames: ["ra"], categories: ["istio-io", "security-istio-io"], columns: [age] }),
  crd("telemetry.istio.io", "v1", "Telemetry", "telemetries", "Namespaced", { shortNames: ["telemetry"], categories: ["istio-io", "telemetry-istio-io"], columns: [age] }),
]

/** Crunchy Data's Postgres Operator (PGO v5): its CRDs print no columns of their own. */
export const PGO_CRDS = [
  crd("postgres-operator.crunchydata.com", "v1beta1", "PostgresCluster", "postgresclusters", "Namespaced", { categories: ["postgres-operator"], columns: [age] }),
  crd("postgres-operator.crunchydata.com", "v1beta1", "PGUpgrade", "pgupgrades", "Namespaced", { categories: ["postgres-operator"], columns: [age] }),
  crd("postgres-operator.crunchydata.com", "v1beta1", "PGAdmin", "pgadmins", "Namespaced", { categories: ["postgres-operator"], columns: [age] }),
]

/** CloudNativePG: Postgres clusters and what hangs off them. */
export const CNPG_CRDS = [
  crd("postgresql.cnpg.io", "v1", "Cluster", "clusters", "Namespaced", {
    categories: ["cnpg"],
    columns: [
      age,
      { name: "Instances", type: "integer", jsonPath: ".status.instances" },
      { name: "Ready", type: "integer", jsonPath: ".status.readyInstances" },
      { name: "Status", type: "string", jsonPath: ".status.phase" },
      { name: "Primary", type: "string", jsonPath: ".status.currentPrimary" },
    ],
  }),
  crd("postgresql.cnpg.io", "v1", "Backup", "backups", "Namespaced", {
    categories: ["cnpg"],
    columns: [
      age,
      { name: "Cluster", type: "string", jsonPath: ".spec.cluster.name" },
      { name: "Method", type: "string", jsonPath: ".spec.method" },
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      { name: "Error", type: "string", jsonPath: ".status.error" },
    ],
  }),
  crd("postgresql.cnpg.io", "v1", "ScheduledBackup", "scheduledbackups", "Namespaced", {
    categories: ["cnpg"],
    columns: [age, { name: "Cluster", type: "string", jsonPath: ".spec.cluster.name" }, { name: "Last Backup", type: "date", jsonPath: ".status.lastScheduleTime" }],
  }),
  crd("postgresql.cnpg.io", "v1", "Pooler", "poolers", "Namespaced", {
    categories: ["cnpg"],
    columns: [age, { name: "Cluster", type: "string", jsonPath: ".spec.cluster.name" }, { name: "Type", type: "string", jsonPath: ".spec.type" }],
  }),
  crd("postgresql.cnpg.io", "v1", "Database", "databases", "Namespaced", {
    categories: ["cnpg"],
    columns: [
      age,
      { name: "Cluster", type: "string", jsonPath: ".spec.cluster.name" },
      { name: "PG Name", type: "string", jsonPath: ".spec.name" },
      { name: "Applied", type: "boolean", jsonPath: ".status.applied" },
      { name: "Message", type: "string", jsonPath: ".status.message" },
    ],
  }),
]

const esoReady: PrinterColumn[] = [
  { name: "Status", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].reason' },
  { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
]
const storeColumns: PrinterColumn[] = [age, ...esoReady, { name: "Capabilities", type: "string", jsonPath: ".status.capabilities" }]

export const SEALED_SECRETS_CRDS = [
  crd("bitnami.com", "v1alpha1", "SealedSecret", "sealedsecrets", "Namespaced", {
    columns: [
      { name: "Status", type: "string", jsonPath: ".status.conditions[0].message" },
      { name: "Synced", type: "string", jsonPath: ".status.conditions[0].status" },
      age,
    ],
  }),
]

export const ESO_CRDS = [
  crd("external-secrets.io", "v1", "ExternalSecret", "externalsecrets", "Namespaced", {
    shortNames: ["es"],
    categories: ["external-secrets"],
    columns: [
      { name: "StoreType", type: "string", jsonPath: ".spec.secretStoreRef.kind" },
      { name: "Store", type: "string", jsonPath: ".spec.secretStoreRef.name" },
      { name: "Refresh Interval", type: "string", jsonPath: ".spec.refreshInterval" },
      ...esoReady,
      age,
    ],
  }),
  crd("external-secrets.io", "v1", "ClusterExternalSecret", "clusterexternalsecrets", "Cluster", {
    shortNames: ["ces"],
    categories: ["external-secrets"],
    columns: [
      { name: "Store", type: "string", jsonPath: ".spec.externalSecretSpec.secretStoreRef.name" },
      { name: "Refresh Interval", type: "string", jsonPath: ".spec.refreshTime" },
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
      age,
    ],
  }),
  crd("external-secrets.io", "v1", "SecretStore", "secretstores", "Namespaced", { shortNames: ["ss"], categories: ["external-secrets"], columns: storeColumns }),
  crd("external-secrets.io", "v1", "ClusterSecretStore", "clustersecretstores", "Cluster", { shortNames: ["css"], categories: ["external-secrets"], columns: storeColumns }),
  crd("external-secrets.io", "v1alpha1", "PushSecret", "pushsecrets", "Namespaced", { categories: ["external-secrets"], columns: [age, ...esoReady] }),
]

const kyvernoPolicyColumns: PrinterColumn[] = [
  { name: "Admission", type: "boolean", jsonPath: ".spec.admission" },
  { name: "Background", type: "boolean", jsonPath: ".spec.background" },
  { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type == "Ready")].status' },
  age,
  { name: "Validate", type: "integer", jsonPath: ".status.rulecount.validate", priority: 1 },
  { name: "Mutate", type: "integer", jsonPath: ".status.rulecount.mutate", priority: 1 },
  { name: "Generate", type: "integer", jsonPath: ".status.rulecount.generate", priority: 1 },
  { name: "Verifyimages", type: "integer", jsonPath: ".status.rulecount.verifyimages", priority: 1 },
  { name: "Message", type: "string", jsonPath: '.status.conditions[?(@.type == "Ready")].message' },
]
const reportColumns: PrinterColumn[] = [
  { name: "Kind", type: "string", jsonPath: ".scope.kind" },
  { name: "Name", type: "string", jsonPath: ".scope.name" },
  { name: "Pass", type: "integer", jsonPath: ".summary.pass" },
  { name: "Fail", type: "integer", jsonPath: ".summary.fail" },
  { name: "Warn", type: "integer", jsonPath: ".summary.warn" },
  { name: "Error", type: "integer", jsonPath: ".summary.error" },
  { name: "Skip", type: "integer", jsonPath: ".summary.skip" },
  age,
]

/** Strimzi 1.4's own: its bridge, MirrorMaker and rebalances aren't in the demo. */
export const STRIMZI_CRDS = [
  crd("kafka.strimzi.io", "v1", "Kafka", "kafkas", "Namespaced", {
    shortNames: ["k"],
    columns: [
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
      { name: "Warnings", type: "string", jsonPath: '.status.conditions[?(@.type=="Warning")].status' },
      { name: "Kafka version", type: "string", jsonPath: ".status.kafkaVersion" },
      { name: "Metadata version", type: "string", jsonPath: ".status.kafkaMetadataVersion" },
    ],
  }),
  crd("kafka.strimzi.io", "v1", "KafkaNodePool", "kafkanodepools", "Namespaced", {
    shortNames: ["knp"],
    columns: [
      { name: "Desired replicas", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Roles", type: "string", jsonPath: ".status.roles" },
      { name: "NodeIds", type: "string", jsonPath: ".status.nodeIds" },
    ],
  }),
  crd("kafka.strimzi.io", "v1", "KafkaTopic", "kafkatopics", "Namespaced", {
    shortNames: ["kt"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".metadata.labels.strimzi\\.io/cluster" },
      { name: "Partitions", type: "integer", jsonPath: ".spec.partitions" },
      { name: "Replication factor", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
    ],
  }),
  crd("kafka.strimzi.io", "v1", "KafkaUser", "kafkausers", "Namespaced", {
    shortNames: ["ku"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".metadata.labels.strimzi\\.io/cluster" },
      { name: "Authentication", type: "string", jsonPath: ".spec.authentication.type" },
      { name: "Authorization", type: "string", jsonPath: ".spec.authorization.type" },
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
    ],
  }),
  crd("kafka.strimzi.io", "v1", "KafkaConnect", "kafkaconnects", "Namespaced", {
    shortNames: ["kc"],
    columns: [
      { name: "Desired replicas", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
    ],
  }),
  crd("kafka.strimzi.io", "v1", "KafkaConnector", "kafkaconnectors", "Namespaced", {
    shortNames: ["kctr"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".metadata.labels.strimzi\\.io/cluster" },
      { name: "Connector class", type: "string", jsonPath: ".spec.class" },
      { name: "Max Tasks", type: "integer", jsonPath: ".spec.tasksMax" },
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
    ],
  }),
  crd("core.strimzi.io", "v1", "StrimziPodSet", "strimzipodsets", "Namespaced", {
    shortNames: ["sps"],
    columns: [
      { name: "Pods", type: "integer", jsonPath: ".status.pods" },
      { name: "Ready Pods", type: "integer", jsonPath: ".status.readyPods" },
      { name: "Current Pods", type: "integer", jsonPath: ".status.currentPods" },
      age,
    ],
  }),
]

/** Longhorn 1.13's own: the rest (settings, images, managers' bookkeeping) aren't in the demo. */
export const LONGHORN_CRDS = [
  crd("longhorn.io", "v1beta2", "Volume", "volumes", "Namespaced", {
    shortNames: ["lhv"],
    columns: [
      { name: "Data Engine", type: "string", jsonPath: ".spec.dataEngine" },
      { name: "State", type: "string", jsonPath: ".status.state" },
      { name: "Robustness", type: "string", jsonPath: ".status.robustness" },
      { name: "Scheduled", type: "string", jsonPath: ".status.conditions[?(@.type=='Schedulable')].status" },
      { name: "Size", type: "string", jsonPath: ".spec.size" },
      { name: "Node", type: "string", jsonPath: ".status.currentNodeID" },
      { name: "Switchover", type: "string", jsonPath: ".status.switchoverState" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("longhorn.io", "v1beta2", "Replica", "replicas", "Namespaced", {
    shortNames: ["lhr"],
    columns: [
      { name: "Data Engine", type: "string", jsonPath: ".spec.dataEngine" },
      { name: "State", type: "string", jsonPath: ".status.currentState" },
      { name: "Node", type: "string", jsonPath: ".spec.nodeID" },
      { name: "Disk", type: "string", jsonPath: ".spec.diskID" },
      { name: "InstanceManager", type: "string", jsonPath: ".status.instanceManagerName" },
      { name: "Image", type: "string", jsonPath: ".status.currentImage" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("longhorn.io", "v1beta2", "Engine", "engines", "Namespaced", {
    shortNames: ["lhe"],
    columns: [
      { name: "Data Engine", type: "string", jsonPath: ".spec.dataEngine" },
      { name: "State", type: "string", jsonPath: ".status.currentState" },
      { name: "Node", type: "string", jsonPath: ".spec.nodeID" },
      { name: "InstanceManager", type: "string", jsonPath: ".status.instanceManagerName" },
      { name: "Image", type: "string", jsonPath: ".status.currentImage" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("longhorn.io", "v1beta2", "Node", "nodes", "Namespaced", {
    shortNames: ["lhn"],
    columns: [
      { name: "Ready", type: "string", jsonPath: ".status.conditions[?(@.type=='Ready')].status" },
      { name: "AllowScheduling", type: "boolean", jsonPath: ".spec.allowScheduling" },
      { name: "Schedulable", type: "string", jsonPath: ".status.conditions[?(@.type=='Schedulable')].status" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("longhorn.io", "v1beta2", "Snapshot", "snapshots", "Namespaced", {
    shortNames: ["lhsnap"],
    columns: [
      { name: "Volume", type: "string", jsonPath: ".spec.volume" },
      { name: "CreationTime", type: "string", jsonPath: ".status.creationTime" },
      { name: "ReadyToUse", type: "boolean", jsonPath: ".status.readyToUse" },
      { name: "RestoreSize", type: "string", jsonPath: ".status.restoreSize" },
      { name: "Size", type: "string", jsonPath: ".status.size" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("longhorn.io", "v1beta2", "Backup", "backups", "Namespaced", {
    shortNames: ["lhb"],
    columns: [
      { name: "SnapshotName", type: "string", jsonPath: ".status.snapshotName" },
      { name: "SnapshotSize", type: "string", jsonPath: ".status.size" },
      { name: "SnapshotCreatedAt", type: "string", jsonPath: ".status.snapshotCreatedAt" },
      { name: "BackupTarget", type: "string", jsonPath: ".status.backupTargetName" },
      { name: "State", type: "string", jsonPath: ".status.state" },
      { name: "LastSyncedAt", type: "string", jsonPath: ".status.lastSyncedAt" },
    ],
  }),
  crd("longhorn.io", "v1beta2", "BackupVolume", "backupvolumes", "Namespaced", {
    shortNames: ["lhbv"],
    columns: [
      { name: "BackupTarget", type: "string", jsonPath: ".spec.backupTargetName" },
      { name: "CreatedAt", type: "string", jsonPath: ".status.createdAt" },
      { name: "LastBackupName", type: "string", jsonPath: ".status.lastBackupName" },
      { name: "LastBackupAt", type: "string", jsonPath: ".status.lastBackupAt" },
      { name: "LastSyncedAt", type: "string", jsonPath: ".status.lastSyncedAt" },
    ],
  }),
  crd("longhorn.io", "v1beta2", "BackupTarget", "backuptargets", "Namespaced", {
    shortNames: ["lhbt"],
    columns: [
      { name: "URL", type: "string", jsonPath: ".spec.backupTargetURL" },
      { name: "Credential", type: "string", jsonPath: ".spec.credentialSecret" },
      { name: "LastBackupAt", type: "string", jsonPath: ".spec.pollInterval" },
      { name: "Available", type: "boolean", jsonPath: ".status.available" },
      { name: "LastSyncedAt", type: "string", jsonPath: ".status.lastSyncedAt" },
    ],
  }),
  crd("longhorn.io", "v1beta2", "RecurringJob", "recurringjobs", "Namespaced", {
    shortNames: ["lhrj"],
    columns: [
      { name: "Groups", type: "string", jsonPath: ".spec.groups" },
      { name: "Task", type: "string", jsonPath: ".spec.task" },
      { name: "Cron", type: "string", jsonPath: ".spec.cron" },
      { name: "RetentionPolicy", type: "string", jsonPath: ".spec.retentionPolicy" },
      { name: "RetainCount", type: "integer", jsonPath: ".spec.retain" },
      { name: "RetainAge", type: "string", jsonPath: ".spec.retainAge" },
      { name: "Concurrency", type: "integer", jsonPath: ".spec.concurrency" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
      { name: "Labels", type: "string", jsonPath: ".spec.labels" },
    ],
  }),
]

/** Cluster API 1.15's own that somebody looks at, and vSphere's behind them. */
export const CAPI_CRDS = [
  crd("cluster.x-k8s.io", "v1beta2", "Cluster", "clusters", "Namespaced", {
    shortNames: ["cl"],
    categories: ["cluster-api"],
    columns: [
      { name: "ClusterClass", type: "string", jsonPath: ".spec.topology.classRef.name" },
      { name: "Available", type: "string", jsonPath: ".status.conditions[?(@.type==\"Available\")].status" },
      { name: "CP Desired", type: "integer", jsonPath: ".status.controlPlane.desiredReplicas" },
      { name: "CP Current", type: "integer", jsonPath: ".status.controlPlane.replicas", priority: 10 },
      { name: "CP Ready", type: "integer", jsonPath: ".status.controlPlane.readyReplicas", priority: 10 },
      { name: "CP Available", type: "integer", jsonPath: ".status.controlPlane.availableReplicas" },
      { name: "CP Up-to-date", type: "integer", jsonPath: ".status.controlPlane.upToDateReplicas" },
      { name: "W Desired", type: "integer", jsonPath: ".status.workers.desiredReplicas" },
      { name: "W Current", type: "integer", jsonPath: ".status.workers.replicas", priority: 10 },
      { name: "W Ready", type: "integer", jsonPath: ".status.workers.readyReplicas", priority: 10 },
      { name: "W Available", type: "integer", jsonPath: ".status.workers.availableReplicas" },
      { name: "W Up-to-date", type: "integer", jsonPath: ".status.workers.upToDateReplicas" },
      { name: "Paused", type: "string", jsonPath: ".status.conditions[?(@.type==\"Paused\")].status", priority: 10 },
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
      { name: "Version", type: "string", jsonPath: ".spec.topology.version" },
    ],
  }),
  crd("cluster.x-k8s.io", "v1beta2", "ClusterClass", "clusterclasses", "Namespaced", {
    shortNames: ["cc"],
    categories: ["cluster-api"],
    columns: [
      { name: "Paused", type: "string", jsonPath: ".status.conditions[?(@.type==\"Paused\")].status", priority: 10 },
      { name: "Variables Ready", type: "string", jsonPath: ".status.conditions[?(@.type==\"VariablesReady\")].status" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("cluster.x-k8s.io", "v1beta2", "MachineDeployment", "machinedeployments", "Namespaced", {
    shortNames: ["md"],
    categories: ["cluster-api"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".spec.clusterName" },
      { name: "Available", type: "string", jsonPath: ".status.conditions[?(@.type==\"Available\")].status" },
      { name: "Desired", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Current", type: "integer", jsonPath: ".status.replicas" },
      { name: "Ready", type: "integer", jsonPath: ".status.readyReplicas" },
      { name: "Available", type: "integer", jsonPath: ".status.availableReplicas" },
      { name: "Up-to-date", type: "integer", jsonPath: ".status.upToDateReplicas" },
      { name: "Paused", type: "string", jsonPath: ".status.conditions[?(@.type==\"Paused\")].status", priority: 10 },
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
      { name: "Version", type: "string", jsonPath: ".spec.template.spec.version" },
    ],
  }),
  crd("cluster.x-k8s.io", "v1beta2", "MachineSet", "machinesets", "Namespaced", {
    shortNames: ["ms"],
    categories: ["cluster-api"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".spec.clusterName" },
      { name: "Desired", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Current", type: "integer", jsonPath: ".status.replicas" },
      { name: "Ready", type: "integer", jsonPath: ".status.readyReplicas" },
      { name: "Available", type: "integer", jsonPath: ".status.availableReplicas" },
      { name: "Up-to-date", type: "integer", jsonPath: ".status.upToDateReplicas" },
      { name: "Paused", type: "string", jsonPath: ".status.conditions[?(@.type==\"Paused\")].status", priority: 10 },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
      { name: "Version", type: "string", jsonPath: ".spec.template.spec.version" },
    ],
  }),
  crd("cluster.x-k8s.io", "v1beta2", "MachinePool", "machinepools", "Namespaced", {
    shortNames: ["mp"],
    categories: ["cluster-api"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".spec.clusterName" },
      { name: "Desired", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Current", type: "integer", jsonPath: ".status.replicas" },
      { name: "Ready", type: "integer", jsonPath: ".status.readyReplicas" },
      { name: "Available", type: "integer", jsonPath: ".status.availableReplicas" },
      { name: "Up-to-date", type: "integer", jsonPath: ".status.upToDateReplicas" },
      { name: "Paused", type: "string", jsonPath: ".status.conditions[?(@.type==\"Paused\")].status", priority: 10 },
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
      { name: "Version", type: "string", jsonPath: ".spec.template.spec.version" },
    ],
  }),
  crd("cluster.x-k8s.io", "v1beta2", "Machine", "machines", "Namespaced", {
    shortNames: ["ma"],
    categories: ["cluster-api"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".spec.clusterName" },
      { name: "Node Name", type: "string", jsonPath: ".status.nodeRef.name" },
      { name: "Provider ID", type: "string", jsonPath: ".spec.providerID", priority: 10 },
      { name: "Failure domain", type: "string", jsonPath: ".status.failureDomain" },
      { name: "Ready", type: "string", jsonPath: ".status.conditions[?(@.type==\"Ready\")].status" },
      { name: "Available", type: "string", jsonPath: ".status.conditions[?(@.type==\"Available\")].status" },
      { name: "Up-to-date", type: "string", jsonPath: ".status.conditions[?(@.type==\"UpToDate\")].status" },
      { name: "Paused", type: "string", jsonPath: ".status.conditions[?(@.type==\"Paused\")].status", priority: 10 },
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
      { name: "Version", type: "string", jsonPath: ".spec.version" },
    ],
  }),
  crd("cluster.x-k8s.io", "v1beta2", "MachineHealthCheck", "machinehealthchecks", "Namespaced", {
    shortNames: ["mhc", "mhcs"],
    categories: ["cluster-api"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".spec.clusterName" },
      { name: "Replicas", type: "integer", jsonPath: ".status.expectedMachines" },
      { name: "Healthy", type: "integer", jsonPath: ".status.currentHealthy" },
      { name: "Paused", type: "string", jsonPath: ".status.conditions[?(@.type==\"Paused\")].status", priority: 10 },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("controlplane.cluster.x-k8s.io", "v1beta2", "KubeadmControlPlane", "kubeadmcontrolplanes", "Namespaced", {
    shortNames: ["kcp"],
    categories: ["cluster-api"],
    columns: [
      { name: "Cluster", type: "string", jsonPath: ".metadata.labels.cluster\\.x-k8s\\.io/cluster-name" },
      { name: "Available", type: "string", jsonPath: ".status.conditions[?(@.type==\"Available\")].status" },
      { name: "Desired", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Current", type: "integer", jsonPath: ".status.replicas" },
      { name: "Ready", type: "integer", jsonPath: ".status.readyReplicas" },
      { name: "Available", type: "integer", jsonPath: ".status.availableReplicas" },
      { name: "Up-to-date", type: "integer", jsonPath: ".status.upToDateReplicas" },
      { name: "Paused", type: "string", jsonPath: ".status.conditions[?(@.type==\"Paused\")].status", priority: 10 },
      { name: "Initialized", type: "boolean", jsonPath: ".status.initialization.controlPlaneInitialized" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
      { name: "Version", type: "string", jsonPath: ".spec.version" },
    ],
  }),
  crd("infrastructure.cluster.x-k8s.io", "v1beta1", "VSphereCluster", "vsphereclusters", "Namespaced", {
    categories: ["cluster-api"],
    columns: [
      { name: "Ready", type: "string", jsonPath: ".status.ready" },
      { name: "Server", type: "string", jsonPath: ".spec.server" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("infrastructure.cluster.x-k8s.io", "v1beta1", "VSphereMachine", "vspheremachines", "Namespaced", {
    categories: ["cluster-api"],
    columns: [
      { name: "Ready", type: "string", jsonPath: ".status.ready" },
      { name: "ProviderID", type: "string", jsonPath: ".spec.providerID" },
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
  crd("infrastructure.cluster.x-k8s.io", "v1beta1", "VSphereMachineTemplate", "vspheremachinetemplates", "Namespaced", {
    categories: ["cluster-api"],
    columns: [
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  }),
]

/** MetalLB's own, and those of FRR-K8s, which runs its BGP sessions. */
export const METALLB_CRDS = [
  crd("metallb.io", "v1beta1", "IPAddressPool", "ipaddresspools", "Namespaced", {
    columns: [
      { name: "Auto Assign", type: "boolean", jsonPath: ".spec.autoAssign" },
      { name: "Avoid Buggy IPs", type: "boolean", jsonPath: ".spec.avoidBuggyIPs" },
      { name: "Addresses", type: "string", jsonPath: ".spec.addresses" },
    ],
  }),
  crd("metallb.io", "v1beta1", "L2Advertisement", "l2advertisements", "Namespaced", {
    columns: [
      { name: "IPAddressPools", type: "string", jsonPath: ".spec.ipAddressPools" },
      { name: "IPAddressPool Selectors", type: "string", jsonPath: ".spec.ipAddressPoolSelectors" },
      { name: "Interfaces", type: "string", jsonPath: ".spec.interfaces" },
      { name: "Node Selectors", type: "string", jsonPath: ".spec.nodeSelectors", priority: 10 },
    ],
  }),
  crd("metallb.io", "v1beta1", "BGPAdvertisement", "bgpadvertisements", "Namespaced", {
    columns: [
      { name: "IPAddressPools", type: "string", jsonPath: ".spec.ipAddressPools" },
      { name: "IPAddressPool Selectors", type: "string", jsonPath: ".spec.ipAddressPoolSelectors" },
      { name: "Peers", type: "string", jsonPath: ".spec.peers" },
      { name: "Node Selectors", type: "string", jsonPath: ".spec.nodeSelectors", priority: 10 },
    ],
  }),
  crd("metallb.io", "v1beta2", "BGPPeer", "bgppeers", "Namespaced", {
    columns: [
      { name: "Address", type: "string", jsonPath: ".spec.peerAddress" },
      { name: "ASN", type: "string", jsonPath: ".spec.peerASN" },
      { name: "BFD Profile", type: "string", jsonPath: ".spec.bfdProfile" },
      { name: "Multi Hops", type: "string", jsonPath: ".spec.ebgpMultiHop" },
    ],
  }),
  crd("metallb.io", "v1beta1", "BFDProfile", "bfdprofiles", "Namespaced"),
  crd("metallb.io", "v1beta1", "Community", "communities", "Namespaced"),
  crd("metallb.io", "v1beta1", "ServiceL2Status", "servicel2statuses", "Namespaced", {
    columns: [
      { name: "Allocated Node", type: "string", jsonPath: ".status.node" },
      { name: "Service Name", type: "string", jsonPath: ".status.serviceName" },
      { name: "Service Namespace", type: "string", jsonPath: ".status.serviceNamespace" },
    ],
  }),
  crd("metallb.io", "v1beta1", "ServiceBGPStatus", "servicebgpstatuses", "Namespaced", {
    columns: [
      { name: "Node", type: "string", jsonPath: ".status.node" },
      { name: "Service Name", type: "string", jsonPath: ".status.serviceName" },
      { name: "Service Namespace", type: "string", jsonPath: ".status.serviceNamespace" },
    ],
  }),
  crd("metallb.io", "v1beta1", "ConfigurationState", "configurationstates", "Namespaced", {
    columns: [{ name: "Result", type: "string", jsonPath: ".status.result" }, { name: "ErrorSummary", type: "string", jsonPath: ".status.errorSummary" }, age],
  }),
  crd("frrk8s.metallb.io", "v1beta1", "BGPSessionState", "bgpsessionstates", "Namespaced", {
    columns: [
      { name: "Node", type: "string", jsonPath: ".status.node" },
      { name: "Peer", type: "string", jsonPath: ".status.peer" },
      { name: "VRF", type: "string", jsonPath: ".status.vrf" },
      { name: "BGP", type: "string", jsonPath: ".status.bgpStatus" },
      { name: "BFD", type: "string", jsonPath: ".status.bfdStatus" },
    ],
  }),
]

const knReady: PrinterColumn[] = [
  { name: "Ready", type: "string", jsonPath: ".status.conditions[?(@.type=='Ready')].status" },
  { name: "Reason", type: "string", jsonPath: ".status.conditions[?(@.type=='Ready')].reason" },
]
const knLatest: PrinterColumn[] = [
  { name: "LatestCreated", type: "string", jsonPath: ".status.latestCreatedRevisionName" },
  { name: "LatestReady", type: "string", jsonPath: ".status.latestReadyRevisionName" },
]

/** Knative Serving's and Eventing's. Serving's Service shares its kind, and its plural, with Kubernetes' own. */
export const KNATIVE_CRDS = [
  crd("serving.knative.dev", "v1", "Service", "services", "Namespaced", { shortNames: ["kservice", "ksvc"], categories: ["all", "knative", "serving"], columns: [{ name: "URL", type: "string", jsonPath: ".status.url" }, ...knLatest, ...knReady] }),
  crd("serving.knative.dev", "v1", "Configuration", "configurations", "Namespaced", { shortNames: ["config", "cfg"], categories: ["all", "knative", "serving"], columns: [...knLatest, ...knReady] }),
  crd("serving.knative.dev", "v1", "Revision", "revisions", "Namespaced", {
    shortNames: ["rev"],
    categories: ["all", "knative", "serving"],
    columns: [
      { name: "Config Name", type: "string", jsonPath: ".metadata.labels['serving\\.knative\\.dev/configuration']" },
      { name: "Generation", type: "string", jsonPath: ".metadata.labels['serving\\.knative\\.dev/configurationGeneration']" },
      ...knReady,
      { name: "Actual Replicas", type: "integer", jsonPath: ".status.actualReplicas" },
      { name: "Desired Replicas", type: "integer", jsonPath: ".status.desiredReplicas" },
    ],
  }),
  crd("serving.knative.dev", "v1", "Route", "routes", "Namespaced", { shortNames: ["rt"], categories: ["all", "knative", "serving"], columns: [{ name: "URL", type: "string", jsonPath: ".status.url" }, ...knReady] }),
  crd("eventing.knative.dev", "v1", "Broker", "brokers", "Namespaced", {
    categories: ["all", "knative", "eventing"],
    columns: [{ name: "URL", type: "string", jsonPath: ".status.address.url" }, age, ...knReady, { name: "Class", type: "string", jsonPath: ".metadata.annotations.eventing\\.knative\\.dev/broker\\.class", priority: 1 }],
  }),
  crd("eventing.knative.dev", "v1", "Trigger", "triggers", "Namespaced", {
    categories: ["all", "knative", "eventing"],
    columns: [{ name: "Broker", type: "string", jsonPath: ".spec.broker" }, { name: "Subscriber_URI", type: "string", jsonPath: ".status.subscriberUri" }, age, ...knReady],
  }),
]

const TRIVY_GROUP = "aquasecurity.github.io"
const trivyImage: PrinterColumn[] = [
  { name: "Repository", type: "string", jsonPath: ".report.artifact.repository" },
  { name: "Tag", type: "string", jsonPath: ".report.artifact.tag" },
]
const trivyScanner: PrinterColumn = { name: "Scanner", type: "string", jsonPath: ".report.scanner.name" }
/** The counts, which it leaves to `-o wide`. */
const trivyCounts = (...names: string[]): PrinterColumn[] => names.map((n) => ({ name: n, type: "integer", jsonPath: `.report.summary.${n.toLowerCase()}Count`, priority: 1 }))
const trivyFound = trivyCounts("Critical", "High", "Medium", "Low")

export const TRIVY_CRDS = [
  crd(TRIVY_GROUP, "v1alpha1", "VulnerabilityReport", "vulnerabilityreports", "Namespaced", { shortNames: ["vuln", "vulns"], columns: [...trivyImage, trivyScanner, age, ...trivyFound, ...trivyCounts("Unknown")] }),
  crd(TRIVY_GROUP, "v1alpha1", "ClusterVulnerabilityReport", "clustervulnerabilityreports", "Cluster", { shortNames: ["clustervuln"], columns: [...trivyImage, trivyScanner, age, ...trivyFound, ...trivyCounts("Unknown")] }),
  crd(TRIVY_GROUP, "v1alpha1", "ExposedSecretReport", "exposedsecretreports", "Namespaced", { shortNames: ["exposedsecret", "exposedsecrets"], columns: [...trivyImage, trivyScanner, age, ...trivyFound] }),
  crd(TRIVY_GROUP, "v1alpha1", "SbomReport", "sbomreports", "Namespaced", { shortNames: ["sbom", "sboms"], columns: [...trivyImage, trivyScanner, age, ...trivyCounts("Components", "Dependencies")] }),
  crd(TRIVY_GROUP, "v1alpha1", "ClusterSbomReport", "clustersbomreports", "Cluster", { shortNames: ["clustersbom"], columns: [...trivyImage, trivyScanner, age, ...trivyCounts("Components", "Dependencies")] }),
  crd(TRIVY_GROUP, "v1alpha1", "ConfigAuditReport", "configauditreports", "Namespaced", { shortNames: ["configaudit", "configaudits"], columns: [trivyScanner, age, ...trivyFound] }),
  crd(TRIVY_GROUP, "v1alpha1", "ClusterConfigAuditReport", "clusterconfigauditreports", "Cluster", { shortNames: ["clusterconfigaudit"], columns: [trivyScanner, age, ...trivyFound] }),
  crd(TRIVY_GROUP, "v1alpha1", "RbacAssessmentReport", "rbacassessmentreports", "Namespaced", { shortNames: ["rbacassessment", "rbacassessments"], columns: [trivyScanner, age, ...trivyFound] }),
  crd(TRIVY_GROUP, "v1alpha1", "ClusterRbacAssessmentReport", "clusterrbacassessmentreports", "Cluster", { shortNames: ["clusterrbacassessmentreport"], columns: [trivyScanner, age, ...trivyFound] }),
  crd(TRIVY_GROUP, "v1alpha1", "InfraAssessmentReport", "infraassessmentreports", "Namespaced", { shortNames: ["infraassessment", "infraassessments"], columns: [trivyScanner, age, ...trivyFound] }),
  crd(TRIVY_GROUP, "v1alpha1", "ClusterInfraAssessmentReport", "clusterinfraassessmentreports", "Cluster", { shortNames: ["clusterinfraassessment"], columns: [trivyScanner, age, ...trivyFound] }),
  crd(TRIVY_GROUP, "v1alpha1", "ClusterComplianceReport", "clustercompliancereports", "Cluster", {
    shortNames: ["compliance"],
    columns: [age, { name: "Fail", type: "integer", jsonPath: ".status.summary.failCount", priority: 1 }, { name: "Pass", type: "integer", jsonPath: ".status.summary.passCount", priority: 1 }],
  }),
]

/** Gatekeeper's own; each template then makes its constraint's (see `gatekeeper.ts`). */
export const GATEKEEPER_CRDS = [crd("templates.gatekeeper.sh", "v1", "ConstraintTemplate", "constrainttemplates", "Cluster", { columns: [age] })]

export const KYVERNO_CRDS = [
  crd("kyverno.io", "v1", "ClusterPolicy", "clusterpolicies", "Cluster", { shortNames: ["cpol"], categories: ["kyverno"], columns: kyvernoPolicyColumns }),
  crd("kyverno.io", "v1", "Policy", "policies", "Namespaced", { shortNames: ["pol"], categories: ["kyverno"], columns: kyvernoPolicyColumns }),
  crd("kyverno.io", "v2", "PolicyException", "policyexceptions", "Namespaced", { shortNames: ["polex"], categories: ["kyverno"], columns: [age] }),
  crd("wgpolicyk8s.io", "v1alpha2", "PolicyReport", "policyreports", "Namespaced", { shortNames: ["polr"], columns: reportColumns }),
  crd("wgpolicyk8s.io", "v1alpha2", "ClusterPolicyReport", "clusterpolicyreports", "Cluster", { shortNames: ["cpolr"], columns: reportColumns }),
]

const xpConditions: PrinterColumn[] = [
  { name: "Synced", type: "string", jsonPath: '.status.conditions[?(@.type=="Synced")].status' },
  { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
]
const pkgColumns: PrinterColumn[] = [
  { name: "Installed", type: "string", jsonPath: '.status.conditions[?(@.type=="Installed")].status' },
  { name: "Healthy", type: "string", jsonPath: '.status.conditions[?(@.type=="Healthy")].status' },
  { name: "Package", type: "string", jsonPath: ".spec.package" },
  age,
]
/** A managed resource type served by one of the Upbound providers (Crossplane v2's namespaced `.m.` groups). */
const managed = (group: string, kind: string, plural: string, cloud: "gcp" | "aws") =>
  crd(group, "v1beta1", kind, plural, "Namespaced", {
    categories: ["crossplane", "managed", cloud],
    columns: [...xpConditions, { name: "External-Name", type: "string", jsonPath: ".metadata.annotations.crossplane\\.io/external-name" }, age],
  })

/** Crossplane itself, and the CRDs its providers install. XR types come from XRDs (see `crossplane.ts`). */
export const CROSSPLANE_CRDS = [
  crd("apiextensions.crossplane.io", "v2", "CompositeResourceDefinition", "compositeresourcedefinitions", "Cluster", {
    shortNames: ["xrd", "xrds"],
    categories: ["crossplane"],
    columns: [{ name: "Established", type: "string", jsonPath: '.status.conditions[?(@.type=="Established")].status' }, age],
  }),
  crd("apiextensions.crossplane.io", "v1", "Composition", "compositions", "Cluster", {
    shortNames: ["comp"],
    categories: ["crossplane"],
    columns: [
      { name: "XR-Kind", type: "string", jsonPath: ".spec.compositeTypeRef.kind" },
      { name: "XR-APIVersion", type: "string", jsonPath: ".spec.compositeTypeRef.apiVersion" },
      age,
    ],
  }),
  crd("pkg.crossplane.io", "v1", "Provider", "providers", "Cluster", { categories: ["crossplane", "pkg"], columns: pkgColumns }),
  crd("pkg.crossplane.io", "v1", "Function", "functions", "Cluster", { categories: ["crossplane", "pkg"], columns: pkgColumns }),
  crd("gcp.m.upbound.io", "v1beta1", "ClusterProviderConfig", "clusterproviderconfigs", "Cluster", { categories: ["crossplane", "providerconfig", "gcp"], columns: [age] }),
  crd("aws.m.upbound.io", "v1beta1", "ClusterProviderConfig", "clusterproviderconfigs", "Cluster", { categories: ["crossplane", "providerconfig", "aws"], columns: [age] }),
  managed("container.gcp.m.upbound.io", "Cluster", "clusters", "gcp"),
  managed("container.gcp.m.upbound.io", "NodePool", "nodepools", "gcp"),
  managed("storage.gcp.m.upbound.io", "Bucket", "buckets", "gcp"),
  managed("eks.aws.m.upbound.io", "Cluster", "clusters", "aws"),
  managed("eks.aws.m.upbound.io", "NodeGroup", "nodegroups", "aws"),
  managed("iam.aws.m.upbound.io", "Role", "roles", "aws"),
  managed("iam.aws.m.upbound.io", "RolePolicyAttachment", "rolepolicyattachments", "aws"),
  managed("s3.aws.m.upbound.io", "Bucket", "buckets", "aws"),
  managed("s3.aws.m.upbound.io", "BucketVersioning", "bucketversionings", "aws"),
  managed("s3.aws.m.upbound.io", "BucketPublicAccessBlock", "bucketpublicaccessblocks", "aws"),
  managed("s3.aws.m.upbound.io", "BucketServerSideEncryptionConfiguration", "bucketserversideencryptionconfigurations", "aws"),
]

export const IDP_CRDS = [
  crd("portal.kubernetic.com", "v1alpha1", "Cluster", "clusters", "Cluster", {
    categories: ["portal"],
    columns: [
      { name: "Environment", type: "string", jsonPath: ".spec.environment" },
      { name: "Provider", type: "string", jsonPath: ".spec.provider" },
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      age,
    ],
  }),
  crd("portal.kubernetic.com", "v1alpha1", "Page", "pages", "Cluster", {
    categories: ["portal"],
    columns: [
      { name: "Title", type: "string", jsonPath: ".spec.title" },
      age,
    ],
  }),
  crd("portal.kubernetic.com", "v1alpha1", "View", "views", "Cluster", {
    categories: ["portal"],
    columns: [
      { name: "Group", type: "string", jsonPath: ".spec.target.group" },
      { name: "Resource", type: "string", jsonPath: ".spec.target.resource" },
    ],
  }),
  crd("portal.kubernetic.com", "v1alpha1", "Form", "forms", "Cluster", {
    categories: ["portal"],
    columns: [{ name: "Title", type: "string", jsonPath: ".spec.title" }],
  }),
  crd("portal.kubernetic.com", "v1alpha1", "AccessPolicy", "accesspolicies", "Cluster", {
    categories: ["portal"],
    shortNames: ["ap"],
  }),
  crd("portal.kubernetic.com", "v1alpha1", "Theme", "themes", "Cluster", {
    categories: ["portal"],
    columns: [
      { name: "Display Name", type: "string", jsonPath: ".spec.displayName" },
      { name: "Preset", type: "string", jsonPath: ".spec.preset" },
      { name: "Default", type: "boolean", jsonPath: ".spec.default" },
    ],
  }),
  crd("portal.kubernetic.com", "v1alpha1", "Profile", "profiles", "Cluster", {
    categories: ["portal"],
    columns: [
      { name: "Display Name", type: "string", jsonPath: ".spec.displayName" },
      { name: "Order", type: "integer", jsonPath: ".spec.order" },
    ],
  }),
]

const instanceLabel = (name: string, key: string): PrinterColumn => ({ name, type: "string", jsonPath: `.metadata.labels.${key.replace(/\./g, "\\.")}` })
const conditionColumn = (name: string, priority?: number): PrinterColumn => ({ name, type: "string", jsonPath: `.status.conditions[?(@.type=="${name}")].status`, ...(priority ? { priority } : {}) })

/**
 * OpenShift's own. Its Route is no CRD but served by its own API server,
 * printed by `printers.ts` as that does.
 */
export const OPENSHIFT_CRDS = [
  crd("config.openshift.io", "v1", "ClusterVersion", "clusterversions", "Cluster", {
    columns: [
      { name: "Version", type: "string", jsonPath: '.status.history[?(@.state=="Completed")].version' },
      conditionColumn("Available"),
      conditionColumn("Progressing"),
      { name: "Since", type: "date", jsonPath: '.status.conditions[?(@.type=="Progressing")].lastTransitionTime' },
      { name: "Status", type: "string", jsonPath: '.status.conditions[?(@.type=="Progressing")].message' },
    ],
  }),
  crd("config.openshift.io", "v1", "ClusterOperator", "clusteroperators", "Cluster", {
    shortNames: ["co"],
    columns: [
      { name: "Version", type: "string", jsonPath: '.status.versions[?(@.name=="operator")].version' },
      conditionColumn("Available"),
      conditionColumn("Progressing"),
      conditionColumn("Degraded"),
      { name: "Since", type: "date", jsonPath: '.status.conditions[?(@.type=="Available")].lastTransitionTime' },
    ],
  }),
  crd("route.openshift.io", "v1", "Route", "routes", "Namespaced", { categories: ["all"] }),
  crd("machine.openshift.io", "v1beta1", "Machine", "machines", "Namespaced", {
    columns: [
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
      instanceLabel("Type", "machine.openshift.io/instance-type"),
      instanceLabel("Region", "machine.openshift.io/region"),
      instanceLabel("Zone", "machine.openshift.io/zone"),
      age,
      { name: "Node", type: "string", jsonPath: ".status.nodeRef.name", priority: 1 },
      { name: "ProviderID", type: "string", jsonPath: ".spec.providerID", priority: 1 },
      { name: "State", type: "string", jsonPath: ".metadata.annotations.machine\\.openshift\\.io/instance-state", priority: 1 },
    ],
  }),
  crd("machine.openshift.io", "v1beta1", "MachineSet", "machinesets", "Namespaced", {
    columns: [
      { name: "Desired", type: "integer", jsonPath: ".spec.replicas" },
      { name: "Current", type: "integer", jsonPath: ".status.replicas" },
      { name: "Ready", type: "integer", jsonPath: ".status.readyReplicas" },
      { name: "Available", type: "string", jsonPath: ".status.availableReplicas" },
      age,
    ],
  }),
  crd("machineconfiguration.openshift.io", "v1", "MachineConfigPool", "machineconfigpools", "Cluster", {
    shortNames: ["mcp"],
    columns: [
      { name: "Config", type: "string", jsonPath: ".status.configuration.name" },
      conditionColumn("Updated"),
      conditionColumn("Updating"),
      conditionColumn("Degraded"),
      { name: "MachineCount", type: "number", jsonPath: ".status.machineCount" },
      { name: "ReadyMachineCount", type: "number", jsonPath: ".status.readyMachineCount" },
      { name: "UpdatedMachineCount", type: "number", jsonPath: ".status.updatedMachineCount" },
      { name: "DegradedMachineCount", type: "number", jsonPath: ".status.degradedMachineCount" },
      age,
    ],
  }),
]

/** Karpenter's, from its charts: the pools and the nodes they launch, and AWS' node class. */
export const KARPENTER_CRDS = [
  crd("karpenter.sh", "v1", "NodePool", "nodepools", "Cluster", {
    categories: ["karpenter"],
    columns: [
      { name: "NodeClass", type: "string", jsonPath: ".spec.template.spec.nodeClassRef.name" },
      { name: "Nodes", type: "string", jsonPath: ".status.nodes" },
      conditionColumn("Ready"),
      age,
      { name: "Weight", type: "integer", jsonPath: ".spec.weight", priority: 1 },
      { name: "CPU", type: "string", jsonPath: ".status.resources.cpu", priority: 1 },
      { name: "Memory", type: "string", jsonPath: ".status.resources.memory", priority: 1 },
    ],
  }),
  crd("karpenter.sh", "v1", "NodeClaim", "nodeclaims", "Cluster", {
    categories: ["karpenter"],
    columns: [
      instanceLabel("Type", "node.kubernetes.io/instance-type"),
      instanceLabel("Capacity", "karpenter.sh/capacity-type"),
      instanceLabel("Zone", "topology.kubernetes.io/zone"),
      { name: "Node", type: "string", jsonPath: ".status.nodeName" },
      conditionColumn("Ready"),
      age,
      { name: "ImageID", type: "string", jsonPath: ".status.imageID", priority: 1 },
      { name: "ID", type: "string", jsonPath: ".status.providerID", priority: 1 },
      { ...instanceLabel("NodePool", "karpenter.sh/nodepool"), priority: 1 },
      { name: "NodeClass", type: "string", jsonPath: ".spec.nodeClassRef.name", priority: 1 },
      conditionColumn("Drifted", 1),
    ],
  }),
  crd("karpenter.k8s.aws", "v1", "EC2NodeClass", "ec2nodeclasses", "Cluster", {
    shortNames: ["ec2nc", "ec2ncs"],
    categories: ["karpenter"],
    columns: [conditionColumn("Ready"), age, { name: "Role", type: "string", jsonPath: ".spec.role", priority: 1 }],
  }),
]

/** The Secrets Store CSI Driver's, which print no columns: `kubectl get` says their names and ages. */
export const SECRETS_STORE_CRDS = [
  crd("secrets-store.csi.x-k8s.io", "v1", "SecretProviderClass", "secretproviderclasses", "Namespaced"),
  crd("secrets-store.csi.x-k8s.io", "v1", "SecretProviderClassPodStatus", "secretproviderclasspodstatuses", "Namespaced"),
]

/** Operator Lifecycle Manager's, and the types the operators it installed there add. */
export const OLM_CRDS = [
  crd("operators.coreos.com", "v1alpha1", "Subscription", "subscriptions", "Namespaced", {
    shortNames: ["sub", "subs"],
    categories: ["olm"],
    columns: [
      { name: "Package", type: "string", jsonPath: ".spec.name" },
      { name: "Source", type: "string", jsonPath: ".spec.source" },
      { name: "Channel", type: "string", jsonPath: ".spec.channel" },
    ],
  }),
  crd("operators.coreos.com", "v1alpha1", "ClusterServiceVersion", "clusterserviceversions", "Namespaced", {
    shortNames: ["csv", "csvs"],
    categories: ["olm"],
    columns: [
      { name: "Display", type: "string", jsonPath: ".spec.displayName" },
      { name: "Version", type: "string", jsonPath: ".spec.version" },
      { name: "Replaces", type: "string", jsonPath: ".spec.replaces" },
      { name: "Phase", type: "string", jsonPath: ".status.phase" },
    ],
  }),
  crd("operators.coreos.com", "v1alpha1", "InstallPlan", "installplans", "Namespaced", {
    shortNames: ["ip"],
    categories: ["olm"],
    columns: [
      { name: "CSV", type: "string", jsonPath: ".spec.clusterServiceVersionNames[0]" },
      { name: "Approval", type: "string", jsonPath: ".spec.approval" },
      { name: "Approved", type: "boolean", jsonPath: ".spec.approved" },
    ],
  }),
  crd("operators.coreos.com", "v1alpha1", "CatalogSource", "catalogsources", "Namespaced", {
    shortNames: ["catsrc"],
    categories: ["olm"],
    columns: [
      { name: "Display", type: "string", jsonPath: ".spec.displayName" },
      { name: "Type", type: "string", jsonPath: ".spec.sourceType" },
      { name: "Publisher", type: "string", jsonPath: ".spec.publisher" },
      age,
    ],
  }),
  crd("operators.coreos.com", "v1", "OperatorGroup", "operatorgroups", "Namespaced", { shortNames: ["og"], categories: ["olm"] }),
  ...OLM_OWNED.map((d) => crd(d.group, d.version, d.kind, d.plural, "Namespaced")),
]
