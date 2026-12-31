import {
  Activity, Ban, Box, Boxes, CircleCheck, CircleHelp, CirclePlay, Clock, Cloud, Compass, Container, Cpu, CreditCard, Database, FileCode,
  Folder, GitBranch, GitCompare, GitPullRequest, Globe, HardDrive, HeartCrack, Hourglass, KeyRound, Layers,
  LayoutDashboard, Network, Palette, Pause, Play, Puzzle, RefreshCw, RotateCcw, Scaling, Search, Server, ServerCog, ServerCrash,
  Settings, Shield, ShieldAlert, ShieldCheck, ShoppingCart, Sparkles, TriangleAlert, Waypoints, Bell, Package, Send, Webhook, Workflow,
  Archive, UserRound, FileKey, ClipboardList, ShieldEllipsis, Vault, KeySquare, CloudUpload, ScrollText, FileCheck, ShieldOff, Blocks, SquareFunction, Cylinder,
  Flame, Siren, Radar, BellRing, Route, Gauge, ChartLine, SquareTerminal, MemoryStick, Star,
  Camera, Hexagon, Sailboat, ListOrdered, BrickWall, Split, IdCard, Plug, Zap, CloudDownload, GitCommitHorizontal, Trash2, LockKeyhole, LockKeyholeOpen, Syringe, Telescope, RadioTower, Stethoscope, Funnel, Inbox, OctagonX, type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"

/** Icons CRs may reference by name (Pages, Views, Forms, actions). */
export const ICONS: Record<string, LucideIcon> = {
  activity: Activity, ban: Ban, "octagon-x": OctagonX, box: Box, boxes: Boxes, "circle-check": CircleCheck, "circle-help": CircleHelp, "circle-play": CirclePlay,
  clock: Clock, cloud: Cloud, compass: Compass, container: Container, cpu: Cpu, "credit-card": CreditCard, database: Database,
  "file-code": FileCode, folder: Folder, "git-branch": GitBranch, "git-compare": GitCompare,
  "git-pull-request": GitPullRequest, globe: Globe, "hard-drive": HardDrive, "heart-crack": HeartCrack,
  hourglass: Hourglass, key: KeyRound, layers: Layers, "layout-dashboard": LayoutDashboard, network: Network,
  palette: Palette, pause: Pause, play: Play, puzzle: Puzzle, "refresh-cw": RefreshCw, "rotate-ccw": RotateCcw,
  scaling: Scaling, search: Search, server: Server, "server-cog": ServerCog, "server-crash": ServerCrash, settings: Settings, shield: Shield,
  "shield-alert": ShieldAlert, "shield-check": ShieldCheck, "shopping-cart": ShoppingCart, sparkles: Sparkles,
  "triangle-alert": TriangleAlert, waypoints: Waypoints, bell: Bell, package: Package, send: Send, webhook: Webhook,
  workflow: Workflow, archive: Archive, user: UserRound, "file-key": FileKey, "clipboard-list": ClipboardList,
  "shield-ellipsis": ShieldEllipsis, vault: Vault, "key-square": KeySquare, "cloud-upload": CloudUpload,
  "scroll-text": ScrollText, "file-check": FileCheck, "shield-off": ShieldOff, blocks: Blocks,
  "square-function": SquareFunction, cylinder: Cylinder, flame: Flame, siren: Siren, radar: Radar,
  "bell-ring": BellRing, route: Route, gauge: Gauge, "chart-line": ChartLine, "square-terminal": SquareTerminal, "memory-stick": MemoryStick, star: Star,
  camera: Camera, hexagon: Hexagon, sailboat: Sailboat, "list-ordered": ListOrdered, "brick-wall": BrickWall, split: Split, "id-card": IdCard, plug: Plug,
  zap: Zap, "cloud-download": CloudDownload, "git-commit-horizontal": GitCommitHorizontal, trash: Trash2, "lock-keyhole": LockKeyhole, "lock-keyhole-open": LockKeyholeOpen,
  syringe: Syringe, telescope: Telescope, "radio-tower": RadioTower, stethoscope: Stethoscope, funnel: Funnel, inbox: Inbox,
  // Cluster providers
  gke: Cloud, eks: Cloud, aks: Cloud, kind: Container, k3s: Cpu, openshift: Cloud,
}

/** Every Explore screen's, left of its trail: the sidebar's own for Explore. */
export const EXPLORE_ICON = "compass"

export const ICON_NAMES = Object.keys(ICONS).filter((n) => !["gke", "eks", "aks", "kind", "k3s", "openshift"].includes(n))

const KIND_ICONS: Record<string, string> = {
  Pod: "box", Deployment: "layers", StatefulSet: "database", DaemonSet: "boxes", ReplicaSet: "layers",
  Service: "network", Ingress: "waypoints", ConfigMap: "file-code", Secret: "key", Namespace: "folder",
  Node: "server", PersistentVolumeClaim: "hard-drive", PersistentVolume: "hard-drive", StorageClass: "hard-drive",
  Rollout: "git-commit-horizontal", AnalysisRun: "gauge", AnalysisTemplate: "clipboard-list", ClusterAnalysisTemplate: "clipboard-list", Experiment: "split",
  Event: "activity", Job: "play", CronJob: "clock", Application: "git-branch", ApplicationSet: "layers", AppProject: "folder",
  Certificate: "shield-check", ClusterIssuer: "shield", Cluster: "globe", Page: "layout-dashboard",
  View: "layers", Form: "sparkles", AccessPolicy: "shield", CustomResourceDefinition: "puzzle",
  EndpointSlice: "network", NetworkPolicy: "shield", Kustomization: "workflow", GitRepository: "git-branch", OCIRepository: "container",
  HelmRepository: "package", HelmChart: "package", HelmRelease: "package", Provider: "send", Alert: "bell", Receiver: "webhook",
  Backup: "archive", ScheduledBackup: "clock", Schedule: "clock", Restore: "rotate-ccw", BackupStorageLocation: "cylinder", VolumeSnapshotLocation: "camera", DeleteBackupRequest: "trash", DownloadRequest: "cloud-download", BackupRepository: "package",
  PodVolumeBackup: "cloud-upload", PodVolumeRestore: "cloud-download", DataUpload: "cloud-upload", DataDownload: "cloud-download", Database: "database", Pooler: "waypoints",
  CertificateRequest: "file-key", Issuer: "shield", Profile: "user",
  ExternalSecret: "key-square", ClusterExternalSecret: "key-square", SecretStore: "vault", ClusterSecretStore: "vault",
  PushSecret: "cloud-upload", SealedSecret: "lock-keyhole", SecretProviderClass: "file-key", SecretProviderClassPodStatus: "file-check",
  ClusterPolicy: "scroll-text", ConstraintTemplate: "scroll-text", PolicyException: "shield-off", PolicyReport: "file-check", ClusterPolicyReport: "file-check",
  CompositeResourceDefinition: "blocks", Composition: "workflow", Function: "square-function", ClusterProviderConfig: "settings",
  KubernetesCluster: "globe", NodePool: "boxes", NodeClaim: "server", EC2NodeClass: "settings", NodeGroup: "boxes", RolePolicyAttachment: "shield",
  BucketVersioning: "settings", BucketPublicAccessBlock: "shield", BucketServerSideEncryptionConfiguration: "key",
  Prometheus: "flame", Alertmanager: "siren", ServiceMonitor: "radar", PodMonitor: "radar", PrometheusRule: "bell-ring",
  AlertmanagerConfig: "route", Grafana: "gauge", GrafanaDashboard: "chart-line", GrafanaDatasource: "database",
  GrafanaFolder: "folder", GrafanaAlertRuleGroup: "bell-ring",
  GatewayClass: "settings", Gateway: "waypoints", HTTPRoute: "route", TLSRoute: "shield-check", GRPCRoute: "route", ReferenceGrant: "key",
  SecurityPolicy: "shield", BackendTrafficPolicy: "gauge", ClientTrafficPolicy: "gauge",
  ImageRepository: "package", ImagePolicy: "package", ImageUpdateAutomation: "refresh-cw",
  IngressRoute: "route", IngressRouteTCP: "route", IngressRouteUDP: "route", Middleware: "blocks", MiddlewareTCP: "blocks",
  TraefikService: "scaling", TLSOption: "shield", TLSStore: "key", ServersTransport: "settings", ServersTransportTCP: "settings",
  VolumeSnapshot: "camera", VolumeSnapshotContent: "camera", VolumeSnapshotClass: "settings",
  VerticalPodAutoscaler: "scaling", VerticalPodAutoscalerCheckpoint: "archive",
  ScaledObject: "scaling", ScaledJob: "play", TriggerAuthentication: "key-square", ClusterTriggerAuthentication: "key-square",
  CloudEventSource: "send", ClusterCloudEventSource: "send", HTTPScaledObject: "globe", InterceptorRoute: "route",
  HorizontalPodAutoscaler: "scaling",
  OpenTelemetryCollector: "telescope", TargetAllocator: "split", OpAMPBridge: "plug", Instrumentation: "syringe",
  GlobalNetworkPolicy: "brick-wall", Tier: "list-ordered", NetworkSet: "network", GlobalNetworkSet: "network", IPPool: "network", IPAddressPool: "network",
  L2Advertisement: "radio-tower", BGPAdvertisement: "radio-tower", ServiceL2Status: "radio-tower", ServiceBGPStatus: "radio-tower", BGPSessionState: "waypoints",
  BGPPeer: "waypoints", HostEndpoint: "server", TigeraStatus: "activity",
  CiliumNetworkPolicy: "brick-wall", CiliumClusterwideNetworkPolicy: "brick-wall", CiliumEndpoint: "plug", CiliumNode: "server",
  CiliumIdentity: "id-card", CiliumLoadBalancerIPPool: "network",
  VirtualService: "route", DestinationRule: "split", ServiceEntry: "globe", Sidecar: "box", PeerAuthentication: "shield-check",
  Workflow: "play", CronWorkflow: "clock", WorkflowTemplate: "workflow", ClusterWorkflowTemplate: "workflow", WorkflowEventBinding: "webhook",
  Pipeline: "workflow", PipelineRun: "play", Task: "clipboard-list", TaskRun: "square-terminal", StepAction: "square-function", CustomRun: "play",
  Machine: "server", MachineSet: "layers", MachineDeployment: "layers", MachinePool: "boxes", MachineHealthCheck: "stethoscope", MachineDrainRule: "list-ordered",
  ClusterClass: "clipboard-list", KubeadmControlPlane: "server-cog", KubeadmConfig: "file-code",
  Revision: "git-commit-horizontal", Broker: "inbox", Trigger: "funnel",
  Kafka: "waypoints", KafkaNodePool: "server", KafkaTopic: "list-ordered", KafkaUser: "user", KafkaConnect: "plug", KafkaConnector: "puzzle",
  VulnerabilityReport: "shield-alert", ClusterVulnerabilityReport: "shield-alert", ExposedSecretReport: "key", ConfigAuditReport: "file-check", ClusterConfigAuditReport: "file-check",
  RbacAssessmentReport: "shield", ClusterRbacAssessmentReport: "shield", InfraAssessmentReport: "server-cog", ClusterInfraAssessmentReport: "server-cog",
  SbomReport: "scroll-text", ClusterSbomReport: "scroll-text", ClusterComplianceReport: "clipboard-list",
  AuthorizationPolicy: "shield", RequestAuthentication: "key-square", Telemetry: "activity",
}

/** Kinds whose name another group also uses, keyed `<group>/<Kind>`. */
const GROUP_KIND_ICONS: Record<string, string> = {
  "postgresql.cnpg.io/Cluster": "database",
  "acme.cert-manager.io/Order": "clipboard-list",
  "acme.cert-manager.io/Challenge": "shield-ellipsis",
  "kyverno.io/Policy": "scroll-text",
  "pkg.crossplane.io/Provider": "package",
  "container.gcp.m.upbound.io/Cluster": "server",
  "eks.aws.m.upbound.io/Cluster": "server",
  "iam.aws.m.upbound.io/Role": "user",
  "storage.gcp.m.upbound.io/Bucket": "cylinder",
  "s3.aws.m.upbound.io/Bucket": "cylinder",
  "platform.acme.io/Bucket": "cylinder",
  "projectcalico.org/NetworkPolicy": "brick-wall",
  "networking.istio.io/Gateway": "sailboat",
  "core.strimzi.io/StrimziPodSet": "boxes",
  "longhorn.io/Volume": "hard-drive",
  "longhorn.io/Replica": "database",
  "longhorn.io/Engine": "cpu",
  "longhorn.io/Snapshot": "camera",
  "longhorn.io/BackupVolume": "package",
  "longhorn.io/BackupTarget": "cylinder",
  "longhorn.io/RecurringJob": "clock",
  "longhorn.io/Setting": "settings",
  "serving.knative.dev/Service": "zap",
  "operators.coreos.com/Subscription": "bell",
  "operators.coreos.com/ClusterServiceVersion": "puzzle",
  "operators.coreos.com/InstallPlan": "clipboard-list",
  "operators.coreos.com/CatalogSource": "package",
  "operators.coreos.com/OperatorGroup": "folder",
  "config.openshift.io/ClusterVersion": "refresh-cw",
  "config.openshift.io/ClusterOperator": "server-cog",
  "route.openshift.io/Route": "route",
  "machine.openshift.io/Machine": "server",
  "machine.openshift.io/MachineSet": "layers",
  "machineconfiguration.openshift.io/MachineConfigPool": "boxes",
  "serving.knative.dev/Configuration": "settings",
  "serving.knative.dev/Route": "route",
}

/** For groups whose kinds aren't known beforehand. */
const GROUP_ICONS: Record<string, string> = {
  "constraints.gatekeeper.sh": "shield-check",
}

export function iconForKind(kind: string | undefined, group?: string): string {
  return (kind && ((group !== undefined && GROUP_KIND_ICONS[`${group}/${kind}`]) || KIND_ICONS[kind])) || (group && GROUP_ICONS[group]) || "puzzle"
}

export function DynamicIcon({ name, className }: { name: string | undefined; className?: string }) {
  const Icon = (name && ICONS[name]) || Box
  return <Icon className={cn("size-4 shrink-0", className)} aria-hidden />
}
