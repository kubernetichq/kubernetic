import { Link } from "react-router"
import type { Column } from "@/api/idp"
import type { ClusterObject, K8sObject, TypeRef } from "@/api/types"
import { Age } from "@/components/atoms/Age"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { LabelChips } from "@/components/atoms/LabelChips"
import { Quantity } from "@/components/atoms/Quantity"
import { StatusBadge } from "@/components/atoms/StatusBadge"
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

/** Resolves a column's link: `$detail` → the object's page, otherwise a URL template. */
export function columnHref(column: Column, obj: ClusterObject, type: TypeRef | undefined): string | undefined {
  if (!column.link) return type ? paths.objectOf(type, obj) : undefined
  if (column.link === "$detail") return type ? paths.objectOf(type, obj) : undefined
  return String(renderString(column.link, obj))
}

/** Renders one column of one object, according to the column's format. */
export function CellValue({ column, obj, type }: { column: Column; obj: ClusterObject | K8sObject; type?: TypeRef }) {
  const envs = useClusterEnvironments()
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
      return empty ? <span className="text-muted-foreground">—</span> : <ClusterBadge name={String(value)} environment={envs[String(value)]} />
    case "link": {
      const href = columnHref(column, obj as ClusterObject, type)
      if (empty || !href) return <span>{empty ? "—" : String(value)}</span>
      if (/^https?:/.test(href)) {
        return <a href={href} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">{String(value)}</a>
      }
      return (
        <Link to={href} className="font-medium text-foreground underline-offset-4 hover:text-primary hover:underline">
          {String(value)}
        </Link>
      )
    }
    case "bytes":
    case "cpu": {
      // A list (a `[*]` path, e.g. every container's request) reads as its sum.
      const q = Array.isArray(value) ? quantityOf(value) : value
      return q === undefined || q === null || q === "" || typeof q === "object" ? <span className="text-muted-foreground">—</span> : <Quantity value={q as string | number} unit={column.format} />
    }
    case "mono":
      return empty ? <span className="text-muted-foreground">—</span> : <span className="block max-w-[28rem] truncate font-mono text-xs" title={String(value)}>{String(value)}</span>
    default:
      if (empty || (Array.isArray(value) && !value.length)) return <span className="text-muted-foreground">—</span>
      // A list of plain values reads as a list: `pg_read_all_data, pg_monitor`.
      if (Array.isArray(value) && value.every((v) => v === null || typeof v !== "object")) return <span className="line-clamp-2">{value.join(", ")}</span>
      if (typeof value === "object") return <span className="font-mono text-xs">{JSON.stringify(value)}</span>
      return <span className="line-clamp-2" title={String(value)}>{String(value)}</span>
  }
}
