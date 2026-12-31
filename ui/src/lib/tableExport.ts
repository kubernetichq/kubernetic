// What a table's "…" offers (`TableMenu`): its rows as CSV, JSON, Markdown or
// YAML, and the kubectl command that lists the same objects from a terminal.

import { stringify } from "yaml"
import { splitNamespaces } from "./names"

/** A table as it is exported: the shown columns' headers, and each row's values under them. */
export interface TableData {
  headers: string[]
  rows: unknown[][]
}

const text = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v))

/** A field of a CSV, quoted when it holds a comma, a quote or a line break (RFC 4180). */
const csvField = (v: unknown) => {
  const s = text(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** The table as CSV, its headers first. */
export function toCsv({ headers, rows }: TableData): string {
  return [headers, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n"
}

/** Each row by its column's header. */
const records = ({ headers, rows }: TableData) => rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? null])))

/** The table as JSON: an array of rows, each by its column's header. */
export const toJson = (data: TableData): string => JSON.stringify(records(data), null, 2) + "\n"

/** The table as YAML: a list of rows, each by its column's header. */
export const toYaml = (data: TableData): string => stringify(records(data))

/** A cell of a Markdown table: on one line, its pipes escaped. */
const mdCell = (v: unknown) => text(v).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ")

/** The table as a Markdown (GitHub's) table. */
export function toMarkdown({ headers, rows }: TableData): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`
  return [line(headers.map(mdCell)), line(headers.map(() => "---")), ...rows.map((r) => line(headers.map((_, i) => mdCell(r[i]))))].join("\n") + "\n"
}

/** Each format a table downloads as: its label, extension and media type. */
export const FORMATS = {
  csv: { label: "CSV", ext: "csv", type: "text/csv;charset=utf-8", render: toCsv },
  json: { label: "JSON", ext: "json", type: "application/json", render: toJson },
  markdown: { label: "Markdown", ext: "md", type: "text/markdown;charset=utf-8", render: toMarkdown },
  yaml: { label: "YAML", ext: "yaml", type: "application/yaml", render: toYaml },
} as const

export type Format = keyof typeof FORMATS

/** A word as a shell reads it: quoted when it holds anything a shell would read otherwise. */
export const shellWord = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

export interface KubectlList {
  /** The type, as `kubectl get` names it; several, where the list is of every type of a group. */
  group: string
  resource: string | string[]
  namespaced: boolean
  /** The clusters listed: each a kubeconfig context of the same name. */
  clusters: string[]
  /** One namespace, several (`a|b`), or none for all of them. */
  namespace?: string
  labelSelector?: string
}

/**
 * The `kubectl get` that lists what the table lists, a line per cluster and
 * namespace (kubectl takes one of each). What the table narrows in the
 * browser (its `where`, the viewer's filters) has no flag: the command lists
 * what the API server is asked for.
 */
export function kubectlCommand({ group, resource, namespaced, clusters, namespace, labelSelector }: KubectlList): string {
  const type = [resource].flat().map((r) => (group ? `${r}.${group}` : r)).join(",")
  const namespaces = namespaced && namespace ? splitNamespaces(namespace) : [undefined]
  return clusters
    .flatMap((cluster) =>
      namespaces.map((ns) =>
        [
          "kubectl get",
          shellWord(type),
          `--context ${shellWord(cluster)}`,
          ...(namespaced ? [ns ? `-n ${shellWord(ns)}` : "-A"] : []),
          ...(labelSelector ? [`-l ${shellWord(labelSelector)}`] : []),
        ].join(" "),
      ),
    )
    .join("\n")
}
