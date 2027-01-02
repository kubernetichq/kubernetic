import type { Column, View } from "@/api/idp"
import type { PrinterColumn, ResourceType, TableColumn } from "@/api/types"
import { stateOf } from "./stateWord"

/** Converts a kubectl JSONPath (`.status.conditions[?(@.type=="Ready")].status`) to our path syntax. */
export function jsonPathToPath(jsonPath: string): string {
  return jsonPath
    .replace(/^\{?\.?/, "")
    .replace(/\}$/, "")
    .replace(/\[\?\(@\.([\w-]+)\s*==\s*["']([^"']+)["']\)\]/g, "[$1=$2]")
    // A quoted key, its dots escaped (`.metadata.labels['serving\.knative\.dev/service']`).
    .replace(/\[(["'])((?:(?!\1).)+)\1\]/g, (_, _quote: string, key: string) => `["${key.replace(/\\\./g, ".")}"]`)
    // A key with dots escaped (`.metadata.labels.io\.kubernetes\.pod\.namespace`) is one key.
    .replace(/(^|\.)((?:[\w/-]+\\\.)+[\w/-]+)/g, (_, _dot: string, key: string) => `["${key.replace(/\\\./g, ".")}"]`)
}

/** What reads by a short form, by its column's name. */
const shortFormat = (name: string) => (/^images?$/i.test(name) ? "image" : /^revision$/i.test(name) ? "revision" : undefined)

function printerColumn(c: PrinterColumn): Column {
  const path = jsonPathToPath(c.jsonPath)
  // What `kubectl get` leaves to `-o wide` is optional here too.
  const priority = c.priority ? { priority: c.priority } : {}
  if (c.type === "date") return { header: c.name, path, format: "age", ...priority }
  // An optional "Status" is a condition's message, not a state.
  // A count of what is ready is a number, not a status.
  const statusy = !c.priority && c.type !== "integer" && c.type !== "number" && /status|ready|phase|health|sync/i.test(c.name)
  // A condition's own status is a state where its name says one (Programmed), else a yes or no (Paused).
  if (c.type === "string" && /^status\.conditions\[type=[^\]]+\]\.status$/.test(path)) return { header: c.name, path, format: statusy || stateOf(c.name) ? "status" : "boolean", ...priority }
  if (c.type === "boolean" && !statusy) return { header: c.name, path, format: "boolean", ...priority }
  if (c.type === "string" && shortFormat(c.name)) return { header: c.name, path, format: shortFormat(c.name), ...priority }
  return { header: c.name, path, format: statusy ? "status" : c.type === "integer" || c.type === "number" ? "number" : "text", ...priority }
}

/** A column of the table the API server prints the type in: its cell, read from the row's `$cells`. */
function tableColumn(c: TableColumn): Column {
  const col: Column = { header: c.name, path: `$cells[${JSON.stringify(c.name)}]` }
  if (c.description) col.description = c.description
  if (c.priority) col.priority = c.priority
  if (/^(status|phase)$/i.test(c.name)) col.format = "status"
  else if (c.type === "integer" || c.type === "number") col.align = "right"
  else if (c.type === "boolean") col.format = "boolean"
  else if (/^ready$/i.test(c.name)) col.format = "ratio"
  // What a running Job hasn't completed yet is no trouble.
  else if (/^completions$/i.test(c.name)) Object.assign(col, { format: "ratio", intents: { Running: "neutral" } })
  else if (/^restarts$/i.test(c.name)) col.format = "countAge"
  else if (shortFormat(c.name)) col.format = shortFormat(c.name)
  return col
}

/**
 * Ready and Desired printed as two counts (a DaemonSet's, a ReplicaSet's) as
 * one Ready of the two, drawn as where the server prints `2/3`. The counts it
 * is made of, and Current, are left to the viewer to turn on.
 */
function readyOfDesired(cols: Column[], counts: Set<string>): Column[] {
  const find = (name: string) => cols.find((c) => c.header.toLowerCase() === name && counts.has(c.header) && !c.priority)
  const ready = find("ready")
  const desired = find("desired")
  if (!ready || !desired) return cols
  const boxes: Column = { header: ready.header, template: `{{${ready.path} ?? 0}}/{{${desired.path} ?? 0}}`, format: "ratio" }
  if (ready.description) boxes.description = ready.description
  const current = find("current")
  return [boxes, ...cols.filter((c) => c !== ready).map((c) => (c === desired || c === current ? { ...c, priority: 1 } : c))]
}

const isCount = (c: { type: string }) => c.type === "integer" || c.type === "number"

const AGE: Column = { header: "Age", path: "metadata.creationTimestamp", format: "age" }
const isAge = (c: Column) => c === AGE

/**
 * A type's own columns, as `kubectl get` prints it: the table its API server
 * defines (Kubernetes' own for its types), or its CRD's printer columns, those
 * with a priority (`-o wide`) optional. The portal adds what a fleet needs:
 * the name opens the object, Cluster and Namespace follow it, and Age counts
 * on rather than standing where the server printed it.
 */
export function defaultColumns(type: ResourceType | undefined, opts: { showCluster: boolean; table?: TableColumn[] }): Column[] {
  const cols: Column[] = [{ header: "Name", path: "metadata.name", format: "link", link: "$detail" }]
  if (opts.showCluster) cols.push({ header: "Cluster", path: "$cluster", format: "cluster" })
  if (type?.namespaced !== false) cols.push({ header: "Namespace", path: "metadata.namespace", format: "namespace" })
  const counts = new Set([...(type?.printerColumns ?? []), ...(opts.table ?? [])].filter(isCount).map((c) => c.name))
  const printed = type?.printerColumns?.length
    ? type.printerColumns.map((c) => (c.jsonPath === ".metadata.creationTimestamp" ? AGE : printerColumn(c)))
    : (opts.table ?? []).filter((c) => c.format !== "name" && c.name !== "Name").map((c) => (c.name === "Age" ? AGE : tableColumn(c)))
  const own = readyOfDesired(printed, counts)
  if (!own.some((c) => !c.priority && !isAge(c))) cols.push({ header: "Status", path: "$status", format: "status" })
  cols.push(...own)
  // One it prints itself may count from something else (an Argo Workflow's, from when it started).
  if (!own.some((c) => c.header === AGE.header)) cols.push(AGE)
  return cols
}

/**
 * The columns a type is listed with: its View's `columns`, else its
 * own (`defaultColumns`) with the view's `extraColumns`. An extra column with
 * the header of one of the type's takes its place; the others go before Age
 * when it closes the columns shown by default, else after the last of those.
 */
export function typeColumns(view: View | undefined, type: ResourceType | undefined, opts: { showCluster: boolean; table?: TableColumn[] }): Column[] {
  if (view?.spec.columns) return view.spec.columns
  const cols = defaultColumns(type, opts)
  const added: Column[] = []
  for (const extra of view?.spec.extraColumns ?? []) {
    const i = cols.findIndex((c) => c.header === extra.header)
    if (i >= 0) cols[i] = extra
    else added.push(extra)
  }
  const last = cols.findLastIndex((c) => !c.priority)
  cols.splice(isAge(cols[last]) ? last : last + 1, 0, ...added)
  return cols
}
