import { Fragment } from "react"
import { Link } from "react-router"
import type { Column } from "@/api/idp"
import { useDiscovery } from "@/api/hooks"
import type { ClusterObject, K8sObject, TypeRef } from "@/api/types"
import { Age } from "@/components/atoms/Age"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { LabelChips } from "@/components/atoms/LabelChips"
import { Quantity } from "@/components/atoms/Quantity"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { parseApiVersion } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { pathValues, quantityOf } from "@/lib/quantity"
import { paths } from "@/lib/routing"
import { renderString } from "@/lib/template"
import { useClusterEnvironments } from "./useClusterEnvironments"

/** A column's value. A path with `[*]` reads a list: `spec.containers[*].image`. */
export function columnValue(column: Column, obj: unknown): unknown {
  if (column.template !== undefined) return renderString(column.template, obj)
  return column.path?.includes("[*]") ? pathValues(obj, column.path) : getPath(obj, column.path)
}

export function columnText(column: Column, obj: unknown): string {
  const v = columnValue(column, obj)
  return v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)
}

/** Where a row's object opens: its own page, unless the table says otherwise (a Page drilling in). */
export type ObjectHref = (obj: ClusterObject) => string

/**
 * Resolves a column's link: `$detail` → the object (`objectHref`, else its
 * page), otherwise a URL template, in which `$value` is the value linked (one
 * item, for a list): `https://{{$value}}`.
 */
export function columnHref(column: Column, obj: ClusterObject, type: TypeRef | undefined, objectHref?: ObjectHref, value?: unknown): string | undefined {
  if (!column.link || column.link === "$detail") return objectHref ? objectHref(obj) : type ? paths.objectOf(type, obj) : undefined
  return String(renderString(column.link, value === undefined ? obj : { ...obj, $value: value }))
}

/** `text` opening `href`: a URL in a new tab, a portal path through the router. */
function linkTo(href: string, text: string) {
  if (/^https?:/.test(href)) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
        {text}
      </a>
    )
  }
  return (
    <Link to={href} className="font-medium text-foreground underline-offset-4 hover:text-primary hover:underline">
      {text}
    </Link>
  )
}

/** What a column's `ref` names, opened: its type is the row's cluster's, found by kind. */
function RefLink({ column, obj, text }: { column: Column; obj: ClusterObject; text: string }) {
  const discovery = useDiscovery(obj.$cluster)
  const ref = getPath(obj, column.ref) as { apiVersion?: string; kind?: string; namespace?: string; name?: string } | undefined
  const group = parseApiVersion(ref?.apiVersion ?? "").group
  const t = ref?.name ? discovery.data?.find((x) => x.group === group && x.kind === ref.kind) : undefined
  if (!t || !ref?.name) return <TruncatedText text={text} className="font-mono text-xs" />
  const href = paths.object({ cluster: obj.$cluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? ref.namespace || obj.metadata.namespace : undefined, name: ref.name })
  return (
    <TruncatedText text={text}>
      <Link to={href} className="font-mono text-xs font-medium text-foreground underline-offset-4 hover:text-primary hover:underline">
        {text}
      </Link>
    </TruncatedText>
  )
}

/** A cluster by its environment: only its cells read the Clusters, not every cell of a table. */
function ClusterCell({ name }: { name: string }) {
  const envs = useClusterEnvironments()
  return <ClusterBadge name={name} environment={envs[name]} />
}

/** Renders one column of one object, according to the column's format. */
export function CellValue({ column, obj, type, objectHref }: { column: Column; obj: ClusterObject | K8sObject; type?: TypeRef; objectHref?: ObjectHref }) {
  const value = columnValue(column, obj)
  const empty = value === undefined || value === null || value === ""
  switch (column.format) {
    case "status":
      return <StatusBadge value={empty ? undefined : String(value)} intents={column.intents} />
    case "age":
      return <Age timestamp={empty ? undefined : String(value)} />
    case "labels":
      return <LabelChips labels={value as Record<string, string>} />
    case "cluster":
      return empty ? <span className="text-muted-foreground">—</span> : <ClusterCell name={String(value)} />
    case "link": {
      if (empty) return <span>—</span>
      if (column.ref) return <RefLink column={column} obj={obj as ClusterObject} text={String(value)} />
      // A list (a list field, or a `[*]` path) links each item, comma separated.
      if (Array.isArray(value) && column.link && column.link !== "$detail") {
        const items = value.filter((v) => v != null && v !== "").map(String)
        if (!items.length) return <span>—</span>
        return (
          <TruncatedText text={items.join(", ")}>
            <span>
              {items.map((item, i) => (
                <Fragment key={i}>
                  {i > 0 && ", "}
                  {linkTo(columnHref(column, obj as ClusterObject, type, objectHref, item)!, item)}
                </Fragment>
              ))}
            </span>
          </TruncatedText>
        )
      }
      const text = String(value)
      const href = columnHref(column, obj as ClusterObject, type, objectHref, value)
      return href ? <TruncatedText text={text}>{linkTo(href, text)}</TruncatedText> : <TruncatedText text={text} />
    }
    case "bytes":
    case "cpu": {
      // A list (a `[*]` path, e.g. every container's request) reads as its sum.
      const q = Array.isArray(value) ? quantityOf(value) : value
      return q === undefined || q === null || q === "" || typeof q === "object" ? <span className="text-muted-foreground">—</span> : <Quantity value={q as string | number} unit={column.format} />
    }
    case "mono": {
      const text = Array.isArray(value) ? value.filter((v) => v != null && v !== "").join(", ") : empty ? "" : String(value)
      return text ? <TruncatedText text={text} className="font-mono text-xs" /> : <span className="text-muted-foreground">—</span>
    }
    default: {
      // A `[*]` path yields a hole for each item without the field: they aren't values.
      const list = Array.isArray(value) ? value.filter((v) => v !== undefined && v !== null && v !== "") : undefined
      if (empty || (list && !list.length)) return <span className="text-muted-foreground">—</span>
      // A list of plain values reads as a list: `pg_read_all_data, pg_monitor`.
      if (list && list.every((v) => typeof v !== "object")) return <TruncatedText text={list.join(", ")} />
      if (typeof value === "object") return <span className="font-mono text-xs">{JSON.stringify(value)}</span>
      return <TruncatedText text={String(value)} />
    }
  }
}
