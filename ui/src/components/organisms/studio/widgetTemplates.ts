import type { CapacityWidget, Widget, WidgetType } from "@/api/idp"

export interface WidgetTemplate {
  type: WidgetType
  label: string
  icon: string
  description: string
  create: (id: string) => Widget
}

const pods = { cluster: "{{scope.cluster}}", namespace: "{{scope.namespace ?? ''}}", group: "", version: "v1", resource: "pods" }

/** A capacity widget's parts for every node in scope: allocatable, running pods' requests and limits, metrics-server's usage. */
export function capacityParts(unit: CapacityWidget["unit"]): Pick<CapacityWidget, "total" | "requested" | "limits" | "used"> {
  const resource = unit === "cpu" ? "cpu" : "memory"
  const running = { cluster: "{{scope.cluster}}", group: "", version: "v1", resource: "pods", where: [{ path: "spec.nodeName", op: "exists" as const }, { path: "status.phase", op: "notin" as const, value: ["Succeeded", "Failed"] }] }
  return {
    total: { query: { cluster: "{{scope.cluster}}", group: "", version: "v1", resource: "nodes" }, sum: `status.allocatable.${resource}` },
    requested: { query: running, sum: `spec.containers[*].resources.requests.${resource}` },
    limits: { query: running, sum: `spec.containers[*].resources.limits.${resource}` },
    used: { query: { cluster: "{{scope.cluster}}", group: "metrics.k8s.io", version: "v1beta1", resource: "nodes" }, sum: `usage.${resource}` },
  }
}

/** What the palette offers. Each starts bound to a sensible query so it shows data immediately. */
export const WIDGET_TEMPLATES: WidgetTemplate[] = [
  {
    type: "stat",
    label: "Stat",
    icon: "activity",
    description: "A count of objects, optionally out of a total.",
    create: (id) => ({ id, type: "stat", title: "Pods running", colSpan: 3, icon: "box", showTotal: true, query: pods, where: [{ path: "$status", op: "eq", value: "Running" }] }),
  },
  {
    type: "capacity",
    label: "Capacity",
    icon: "gauge",
    description: "CPU or memory requested, limited and used, against what the nodes allocate.",
    create: (id) => ({ id, type: "capacity", title: "Memory", colSpan: 6, icon: "memory-stick", unit: "bytes", ...capacityParts("bytes") }),
  },
  {
    type: "table",
    label: "Table",
    icon: "layers",
    description: "Objects with columns, search, row actions and selection.",
    create: (id) => ({
      id,
      type: "table",
      title: "Deployments",
      colSpan: 12,
      rowClick: "select",
      search: true,
      actions: ["scale", "restart"],
      query: { cluster: "{{scope.cluster}}", namespace: "{{scope.namespace ?? ''}}", group: "apps", version: "v1", resource: "deployments" },
      columns: [
        { header: "Name", path: "metadata.name", format: "link", link: "$detail" },
        { header: "Cluster", path: "$cluster", format: "cluster" },
        { header: "Namespace", path: "metadata.namespace" },
        { header: "Status", path: "$status", format: "status" },
        { header: "Age", path: "metadata.creationTimestamp", format: "age" },
      ],
    }),
  },
  {
    type: "chart",
    label: "Chart",
    icon: "activity",
    description: "Objects counted by a field: bars or a stacked bar.",
    create: (id) => ({ id, type: "chart", title: "Pods by status", colSpan: 6, chart: "bar", groupBy: "$status", query: pods }),
  },
  {
    type: "cards",
    label: "Cards",
    icon: "boxes",
    description: "A card per object, linking somewhere.",
    create: (id) => ({
      id,
      type: "cards",
      title: "Clusters",
      colSpan: 12,
      query: { cluster: "mgmt-eu-west", group: "idp.kubernetic.io", version: "v1alpha1", resource: "clusters" },
      card: { title: "spec.displayName", subtitle: "metadata.name", status: "status.phase", icon: "spec.provider", link: "/explore/{{metadata.name}}" },
    }),
  },
  {
    type: "filter",
    label: "Filter",
    icon: "search",
    description: "A value picker other widgets bind to. Cluster and namespace are the top bar's.",
    create: (id) => ({ id, type: "filter", control: "select", label: "Status", options: ["Running", "Pending", "Failed"], allowAll: true, colSpan: 3 }),
  },
  {
    type: "detail",
    label: "Detail",
    icon: "file-code",
    description: "Fields of one object — usually a table's selected row.",
    create: (id) => ({ id, type: "detail", title: "Selected", colSpan: 4, source: "", emptyText: "Select a row.", fields: [{ header: "Name", path: "metadata.name" }, { header: "Labels", path: "metadata.labels", format: "labels" }] }),
  },
  {
    type: "tree",
    label: "Resource tree",
    icon: "waypoints",
    description: "What an object manages, as a graph with each resource's state.",
    create: (id) => ({
      id,
      type: "tree",
      title: "Resources",
      colSpan: 12,
      source: "",
      resources: "status.resources",
      cluster: "spec.destination.name",
      rootBadges: [
        { header: "Health", path: "status.health.status", format: "status" },
        { header: "Sync", path: "status.sync.status", format: "status" },
      ],
      badges: [
        { header: "Health", path: "health.status", format: "status" },
        { header: "Sync", path: "status", format: "status" },
      ],
      emptyText: "Select an application.",
    }),
  },
  {
    type: "form",
    label: "Form",
    icon: "sparkles",
    description: "Embeds a ResourceForm.",
    create: (id) => ({ id, type: "form", colSpan: 6, form: "web-service" }),
  },
  {
    type: "markdown",
    label: "Text",
    icon: "file-code",
    description: "Markdown: headings, bold, code, links, lists.",
    create: (id) => ({ id, type: "markdown", colSpan: 12, content: "### Heading\nSome **text** with `code`." }),
  },
]

export function uniqueId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base
  let i = 2
  while (taken.has(`${base}-${i}`)) i++
  return `${base}-${i}`
}
