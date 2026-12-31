# Common CRDs on Kubernetes and OpenShift

The custom resources a portal user is most likely to meet, ordered by how
many clusters have them installed, and how far Kubernetic covers each.
"Covered" means built-in Views and, for most, a Page, in the integration's own
file (`ui/src/seed/integrations/`); every other type is still listed and opened
as `kubectl get` prints it, just without a View of its own.

## How it is ordered

No registry counts installed CRDs, so the order is an estimate of the share of
clusters that serve the API, from:

- **What platforms install by default.** GKE serves VolumeSnapshots, the
  VerticalPodAutoscaler and Gateway API on every cluster; AKS and EKS ship the
  CSI snapshot controller as an add-on; every OpenShift cluster serves OLM,
  Prometheus Operator and its own `*.openshift.io` APIs; k3s ships Traefik.
- **How widely a project is adopted.** CNCF annual surveys, Artifact Hub and
  Helm chart downloads, GitHub stars, and the managed add-ons clouds offer
  for it (AKS's KEDA, Calico and Cilium options, EKS's Karpenter).
- **Whether people use it, not only have it.** A CNI's CRDs are on every node
  but its users mostly touch its network policies; those are what the Views
  are for.

Treat neighbouring ranks as roughly equal. It is reviewed when a project's
reach changes enough to move it a band (a platform starts or stops installing
it).

## The list

| # | Project | API groups | Kinds people use | Installed by | Portal |
|---|---|---|---|---|---|
| 1 | CSI volume snapshots | `snapshot.storage.k8s.io` | VolumeSnapshot, VolumeSnapshotContent, VolumeSnapshotClass | GKE, AKS, OpenShift, Rancher; EKS add-on | **Covered** (`snapshots` Page) |
| 2 | cert-manager | `cert-manager.io`, `acme.cert-manager.io` | Certificate, Issuer, ClusterIssuer, CertificateRequest, Order, Challenge | Most clusters serving TLS; OpenShift operator | Covered (`certificates`) |
| 3 | Prometheus Operator | `monitoring.coreos.com` | Prometheus, Alertmanager, ServiceMonitor, PodMonitor, PrometheusRule, AlertmanagerConfig | kube-prometheus-stack; every OpenShift | Covered (`monitoring`); not yet Probe, ScrapeConfig, ThanosRuler |
| 4 | Argo CD | `argoproj.io` | Application, AppProject, ApplicationSet | OpenShift GitOps; Helm | **Covered** (`argocd` Page) |
| 5 | Vertical Pod Autoscaler | `autoscaling.k8s.io` | VerticalPodAutoscaler, VerticalPodAutoscalerCheckpoint | Every GKE cluster; AKS add-on; OpenShift operator | **Covered** (`autoscaling` Page) |
| 6 | Gateway API | `gateway.networking.k8s.io` | GatewayClass, Gateway, HTTPRoute, GRPCRoute, TLSRoute, ReferenceGrant | GKE; OpenShift 4.19+; Istio, Cilium, Envoy Gateway | Covered (`gateway`); not yet GRPCRoute, ReferenceGrant views |
| 7 | Calico | `projectcalico.org`, `operator.tigera.io` | NetworkPolicy, GlobalNetworkPolicy, Tier, NetworkSet, GlobalNetworkSet, IPPool, BGPPeer, HostEndpoint, TigeraStatus | AKS and EKS network policy options; most self-managed clusters | **Covered** (`calico` Page) |
| 8 | Cilium | `cilium.io` | CiliumNetworkPolicy, CiliumClusterwideNetworkPolicy, CiliumEndpoint, CiliumNode, CiliumIdentity, CiliumLoadBalancerIPPool | GKE Dataplane V2, AKS (Azure CNI by Cilium), EKS Anywhere, Talos | **Covered** (`cilium` Page) |
| 9 | Istio | `networking.istio.io`, `security.istio.io`, `telemetry.istio.io` | VirtualService, DestinationRule, Gateway, ServiceEntry, Sidecar, PeerAuthentication, AuthorizationPolicy, RequestAuthentication | OpenShift Service Mesh; GKE (Cloud Service Mesh); Helm | **Covered** (`istio` Page) |
| 10 | External Secrets | `external-secrets.io` | ExternalSecret, SecretStore, ClusterSecretStore, ClusterExternalSecret, PushSecret | Helm; OpenShift operator | Covered (`external-secrets`) |
| 11 | Operator Lifecycle Manager | `operators.coreos.com` | Subscription, ClusterServiceVersion, InstallPlan, CatalogSource, OperatorGroup | Every OpenShift and OKD; operatorhub.io | **Covered** (`olm` Page) |
| 12 | OpenShift platform | `config.openshift.io`, `route.openshift.io`¹, `machine.openshift.io`, `machineconfiguration.openshift.io` | ClusterVersion, ClusterOperator, Route, MachineSet, Machine, MachineConfigPool | Every OpenShift | **Covered** (`openshift` Page; Routes on `networking`) |
| 13 | KEDA | `keda.sh`, `eventing.keda.sh`, `http.keda.sh` | ScaledObject, ScaledJob, TriggerAuthentication, ClusterTriggerAuthentication, CloudEventSource, ClusterCloudEventSource, HTTPScaledObject, InterceptorRoute | AKS add-on; OpenShift Custom Metrics Autoscaler; Helm | **Covered** (`keda` Page) |
| 14 | Flux | `*.toolkit.fluxcd.io` | Kustomization, HelmRelease, GitRepository, OCIRepository, HelmRepository, HelmChart, Bucket, ImageRepository, ImagePolicy, ImageUpdateAutomation, Alert, Provider, Receiver; `source.extensions.fluxcd.io` ArtifactGenerator | Helm, `flux bootstrap`; AKS GitOps extension | **Covered** (`flux` Page) |
| 15 | Velero / OADP | `velero.io` | Backup, Restore, Schedule, BackupStorageLocation, VolumeSnapshotLocation, PodVolumeBackup, PodVolumeRestore, DataUpload, DataDownload, BackupRepository | OpenShift API for Data Protection; Helm | Covered (`velero`) |
| 16 | Kyverno | `kyverno.io`, `wgpolicyk8s.io` | ClusterPolicy, Policy, PolicyException, PolicyReport | Helm | Covered (`kyverno`) |
| 17 | Karpenter | `karpenter.sh`, `karpenter.k8s.aws` | NodePool, NodeClaim, EC2NodeClass | EKS Auto Mode; Helm | **Covered** (`karpenter` Page) |
| 18 | Traefik | `traefik.io` | IngressRoute, Middleware, TraefikService, TLSOption | k3s, Rancher Desktop | Covered (`traefik`) |
| 19 | Secrets Store CSI Driver | `secrets-store.csi.x-k8s.io` | SecretProviderClass, SecretProviderClassPodStatus | AKS Key Vault add-on; EKS, GKE providers | **Covered** (`secrets-store` Page) |
| 20 | Sealed Secrets | `bitnami.com` | SealedSecret | Helm | **Covered** (`sealed-secrets` Page) |
| 21 | Argo Rollouts | `argoproj.io` | Rollout, AnalysisTemplate, ClusterAnalysisTemplate, AnalysisRun, Experiment | Helm | **Covered** (`argo-rollouts` Page) |
| 22 | MetalLB | `metallb.io` | IPAddressPool, L2Advertisement, BGPPeer, BGPAdvertisement | Bare metal; OpenShift operator | **Covered** (`metallb` Page) |
| 23 | OpenTelemetry Operator | `opentelemetry.io` | OpenTelemetryCollector, Instrumentation | Helm; OpenShift Red Hat build of OpenTelemetry | **Covered** (`opentelemetry` Page) |
| 24 | Tekton | `tekton.dev` | Pipeline, Task, PipelineRun, TaskRun | OpenShift Pipelines | **Covered** (`tekton` Page) |
| 25 | Gatekeeper | `templates.gatekeeper.sh`, `constraints.gatekeeper.sh` | ConstraintTemplate, constraints | AKS Azure Policy; GKE Policy Controller | **Covered** (`gatekeeper` Page) |
| 26 | CloudNativePG | `postgresql.cnpg.io` | Cluster, Backup, ScheduledBackup, Pooler, Database | Helm | Covered (`cnpg`) |
| 27 | Crossplane | `*.crossplane.io` | CompositeResourceDefinition, Composition, Provider, Function | Helm | Covered (`crossplane`) |
| 28 | Grafana Operator | `grafana.integreatly.org` | Grafana, GrafanaDashboard, GrafanaDatasource, GrafanaFolder | Helm; OperatorHub | Covered (`monitoring`); not yet GrafanaFolder |
| 29 | Strimzi | `kafka.strimzi.io` | Kafka, KafkaTopic, KafkaUser, KafkaConnect | AMQ Streams on OpenShift; Helm | **Covered** (`strimzi` Page) |
| 30 | Knative | `serving.knative.dev`, `eventing.knative.dev` | Service, Configuration, Revision, Route, Broker, Trigger | OpenShift Serverless | **Covered** (`knative` Page) |
| 31 | Cluster API | `cluster.x-k8s.io` | Cluster, MachineDeployment, Machine | Management clusters; Rancher Turtles | **Covered** (`cluster-api` Page) |
| 32 | Longhorn | `longhorn.io` | Volume, Replica, Engine, BackupTarget | Rancher, Harvester | **Covered** (`longhorn` Page) |
| 33 | Rook Ceph | `ceph.rook.io` | CephCluster, CephBlockPool, CephFilesystem, CephObjectStore | OpenShift Data Foundation; Helm | Not yet |
| 34 | KubeVirt | `kubevirt.io`, `cdi.kubevirt.io` | VirtualMachine, VirtualMachineInstance, DataVolume | OpenShift Virtualization; Harvester | Not yet |
| 35 | Trivy Operator | `aquasecurity.github.io` | VulnerabilityReport, ExposedSecretReport, SbomReport, ConfigAuditReport, RbacAssessmentReport, InfraAssessmentReport, their Cluster variants, ClusterComplianceReport | Helm | **Covered** (`trivy` Page) |
| 36 | Elastic (ECK) | `elasticsearch.k8s.elastic.co`, `kibana.k8s.elastic.co` | Elasticsearch, Kibana, Beat, Agent | Helm; OperatorHub | Not yet |
| 37 | NVIDIA GPU Operator | `nvidia.com` | ClusterPolicy, NVIDIADriver | GPU clusters | Not yet |
| 38 | AWS Load Balancer Controller | `elbv2.k8s.aws` | TargetGroupBinding, IngressClassParams | EKS | Not yet |
| 39 | Linkerd | `linkerd.io`, `policy.linkerd.io` | ServiceProfile, Server, AuthorizationPolicy | Helm | Not yet |
| 40 | Kong | `configuration.konghq.com` | KongPlugin, KongConsumer, KongIngress | Helm | Not yet |
| 41 | Argo Workflows | `argoproj.io` | Workflow, CronWorkflow, WorkflowTemplate, ClusterWorkflowTemplate, WorkflowEventBinding | Helm; Kubeflow Pipelines | **Covered** (`argo-workflows` Page) |

¹ `route.openshift.io` is served by OpenShift's own API server, not a CRD,
but it is the OpenShift type everyone uses, so it rides with the rest.

## What the latest five cover

The first five that had no Views were added together:

- **Snapshots** (`snapshots`): VolumeSnapshots by readiness and source claim,
  their contents and classes, a claim's own on its Snapshots tab.
- **Autoscaling** (`autoscaling`): VerticalPodAutoscalers with their mode and
  per-container recommendations against what the pods request.
- **Calico** (`calico`): policy tiers and their policies in order, network
  sets, IP pools, BGP peers, host endpoints, and the operator's health.
- **Cilium** (`cilium`): network policies cluster-wide and namespaced,
  endpoints with their identity and state, nodes and load-balancer IP pools.
- **Istio** (`istio`): virtual services, destination rules and gateways,
  service entries for what is outside the mesh, and the mTLS and
  authorization policies.
- **Operator Lifecycle Manager** (`olm`): the operators installed, each once,
  their subscriptions and what keeps them from an upgrade, the install plans to
  approve, the catalogs and the operator groups.

The next is the first row that says "Not yet".
