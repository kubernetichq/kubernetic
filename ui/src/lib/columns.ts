import type { Column } from "@/api/idp"
import type { PrinterColumn, ResourceType } from "@/api/types"

/** Converts a kubectl JSONPath (`.status.conditions[?(@.type=="Ready")].status`) to our path syntax. */
export function jsonPathToPath(jsonPath: string): string {
  return jsonPath
    .replace(/^\{?\.?/, "")
    .replace(/\}$/, "")
    .replace(/\[\?\(@\.([\w-]+)\s*==\s*["']([^"']+)["']\)\]/g, "[$1=$2]")
}

function printerColumn(c: PrinterColumn): Column {
  const path = jsonPathToPath(c.jsonPath)
  if (c.type === "date") return { header: c.name, path, format: "age" }
  const statusy = /status|ready|phase|health|sync/i.test(c.name)
  return { header: c.name, path, format: statusy ? "status" : c.type === "integer" || c.type === "number" ? "number" : "text" }
}

/** Columns for types without a ResourceView: kubectl's defaults plus the CRD's printer columns. */
export function defaultColumns(type: ResourceType | undefined, opts: { showCluster: boolean }): Column[] {
  const cols: Column[] = [{ header: "Name", path: "metadata.name", format: "link", link: "$detail" }]
  if (opts.showCluster) cols.push({ header: "Cluster", path: "$cluster", format: "cluster" })
  if (type?.namespaced !== false) cols.push({ header: "Namespace", path: "metadata.namespace" })
  const printer = (type?.printerColumns ?? []).filter((c) => !c.priority && c.jsonPath !== ".metadata.creationTimestamp")
  if (printer.length) cols.push(...printer.map(printerColumn))
  else cols.push({ header: "Status", path: "$status", format: "status" })
  cols.push({ header: "Age", path: "metadata.creationTimestamp", format: "age" })
  return cols
}
