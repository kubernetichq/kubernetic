import type { ResourceType } from "../types"

const t = (
  group: string,
  version: string,
  resource: string,
  kind: string,
  namespaced: boolean,
  shortNames?: string[],
  categories?: string[],
): ResourceType => ({ group, version, resource, kind, namespaced, shortNames, categories, builtin: true })

/** Resource types every cluster serves. CRD-backed types are discovered from CRD objects. */
export const BUILTIN_TYPES: ResourceType[] = [
  t("", "v1", "pods", "Pod", true, ["po"], ["all", "workloads"]),
  t("", "v1", "services", "Service", true, ["svc"], ["all", "networking"]),
  t("", "v1", "configmaps", "ConfigMap", true, ["cm"], ["config"]),
  t("", "v1", "secrets", "Secret", true, [], ["config"]),
  t("", "v1", "namespaces", "Namespace", false, ["ns"], ["cluster"]),
  t("", "v1", "nodes", "Node", false, ["no"], ["cluster"]),
  t("", "v1", "persistentvolumeclaims", "PersistentVolumeClaim", true, ["pvc"], ["storage"]),
  t("", "v1", "persistentvolumes", "PersistentVolume", false, ["pv"], ["storage"]),
  t("", "v1", "events", "Event", true, ["ev"], ["cluster"]),
  t("", "v1", "serviceaccounts", "ServiceAccount", true, ["sa"], ["config"]),
  t("", "v1", "resourcequotas", "ResourceQuota", true, ["quota"], ["config"]),
  t("apps", "v1", "deployments", "Deployment", true, ["deploy"], ["all", "workloads"]),
  t("apps", "v1", "statefulsets", "StatefulSet", true, ["sts"], ["all", "workloads"]),
  t("apps", "v1", "daemonsets", "DaemonSet", true, ["ds"], ["all", "workloads"]),
  t("apps", "v1", "replicasets", "ReplicaSet", true, ["rs"], ["all", "workloads"]),
  t("batch", "v1", "jobs", "Job", true, [], ["all", "workloads"]),
  t("batch", "v1", "cronjobs", "CronJob", true, ["cj"], ["all", "workloads"]),
  t("discovery.k8s.io", "v1", "endpointslices", "EndpointSlice", true, [], ["networking"]),
  t("networking.k8s.io", "v1", "ingresses", "Ingress", true, ["ing"], ["networking"]),
  t("networking.k8s.io", "v1", "networkpolicies", "NetworkPolicy", true, ["netpol"], ["networking"]),
  t("autoscaling", "v2", "horizontalpodautoscalers", "HorizontalPodAutoscaler", true, ["hpa"], ["workloads"]),
  t("storage.k8s.io", "v1", "storageclasses", "StorageClass", false, ["sc"], ["storage"]),
  t("rbac.authorization.k8s.io", "v1", "roles", "Role", true, [], ["rbac"]),
  t("rbac.authorization.k8s.io", "v1", "rolebindings", "RoleBinding", true, [], ["rbac"]),
  t("rbac.authorization.k8s.io", "v1", "clusterroles", "ClusterRole", false, [], ["rbac"]),
  t("rbac.authorization.k8s.io", "v1", "clusterrolebindings", "ClusterRoleBinding", false, [], ["rbac"]),
  t("apiextensions.k8s.io", "v1", "customresourcedefinitions", "CustomResourceDefinition", false, ["crd"], ["cluster"]),
  // metrics-server's aggregated API: what each node and pod uses now. Listed, never stored or watched.
  t("metrics.k8s.io", "v1beta1", "nodes", "NodeMetrics", false),
  t("metrics.k8s.io", "v1beta1", "pods", "PodMetrics", true),
]

/** OLM's aggregated API, where it is installed: what its catalogs offer. Listed, never stored or watched. */
export const PACKAGE_TYPE: ResourceType = {
  ...t("packages.operators.coreos.com", "v1", "packagemanifests", "PackageManifest", true),
  builtin: false,
  printerColumns: [{ name: "Catalog", type: "string", jsonPath: ".status.catalogSourceDisplayName" }, { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" }],
}

export const METRICS_GROUP = "metrics.k8s.io"
