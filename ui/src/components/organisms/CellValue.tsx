import { Fragment } from "react"
import { Link } from "react-router"
import { HUB_CLUSTER, LOCAL_MODE, type Column } from "@/api/idp"
import { useDiscovery } from "@/api/hooks"
import type { ClusterObject, K8sObject, TypeRef } from "@/api/types"
import { Age } from "@/components/atoms/Age"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { CronText } from "@/components/atoms/CronText"
import { LabelChips } from "@/components/atoms/LabelChips"
import { Quantity } from "@/components/atoms/Quantity"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { nextRun } from "@/lib/cron"
import { displayStatus, formatDuration, parseApiVersion } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { pathValues, quantityOf } from "@/lib/quantity"
import { paths } from "@/lib/routing"
import { renderLink, renderString } from "@/lib/template"
import { useClusterEnvironments } from "./useClusterEnvironments"

/** What runs on a schedule but won't: its next run is none. */
const NOT_RUNNING = new Set(["Paused", "Suspended", "FailedValidation"])

/**
 * A column's value. A path with `[*]` reads a list: `spec.containers[*].image`. A `duration` is in
 * seconds, and a `nextRun` the time of it.
 */
export function columnValue(column: Column, obj: unknown): unknown {
  const v = rawValue(column, obj)
  if (column.format === "duration") {
    const [from, to] = String(v ?? "").split("/").map((t) => Date.parse(t))
    return Number.isNaN(from) || to === undefined || Number.isNaN(to) ? undefined : Math.max(0, (to - from) / 1000)
  }
  if (column.format === "nextRun") {
    const at = v && !NOT_RUNNING.has(displayStatus(obj as K8sObject) ?? "") ? nextRun(String(v)) : undefined
    return at === undefined ? undefined : new Date(at).toISOString()
  }
  return v
}

function rawValue(column: Column, obj: unknown): unknown {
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
  return renderLink(column.link, value === undefined ? obj : { ...obj, $value: value })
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

/** A reference to another object, as a column's `ref` reads it. */
type ObjectReference = { apiVersion?: string; kind?: string; namespace?: string; name?: string }

/**
 * What a reference names, opened: its type is the cluster's of `at` (the row's object), found by kind, or
 * the column's `refType` where it names none; `at`'s namespace stands in for one left out. Plain text while
 * the cluster serves no such kind.
 */
function RefAnchor({ column, at, target, text }: { column: Column; at: ClusterObject; target: ObjectReference | undefined; text: string }) {
  const discovery = useDiscovery(at.$cluster)
  const group = target?.apiVersion ? parseApiVersion(target.apiVersion).group : (column.refType?.group ?? "")
  const kind = target?.kind ?? column.refType?.kind
  const t = target?.name && kind ? discovery.data?.find((x) => x.group === group && x.kind === kind) : undefined
  if (!t || !target?.name) return <span className="font-mono text-xs">{text}</span>
  const href = paths.object({ cluster: at.$cluster, group: t.group, version: t.version, resource: t.resource, namespace: t.namespaced ? target.namespace || at.metadata?.namespace : undefined, name: target.name })
  return (
    <Link to={href} className="font-mono text-xs font-medium text-foreground underline-offset-4 hover:text-primary hover:underline">
      {text}
    </Link>
  )
}

/** What is at a column's `ref`: of several paths (`a ?? b`), the first that holds something. */
function refAt(obj: K8sObject, ref: string | undefined): unknown {
  for (const path of ref?.split("??").map((p) => p.trim()) ?? []) {
    const at = path.includes("[*]") ? pathValues(obj, path) : getPath(obj, path)
    if (at != null) return at
  }
}

/** What a column's `ref` names: one reference, or a list of them, each linked by its name. */
function RefLink({ column, obj, at, text }: { column: Column; obj: K8sObject; at: ClusterObject; text: string }) {
  const refs = refAt(obj, column.ref)
  if (!Array.isArray(refs)) {
    return (
      <TruncatedText text={text}>
        <RefAnchor column={column} at={at} target={refs as ObjectReference | undefined} text={text} />
      </TruncatedText>
    )
  }
  const items = (refs as (ObjectReference | undefined)[]).filter((r): r is ObjectReference & { name: string } => !!r?.name)
  if (!items.length) return <span className="text-muted-foreground">—</span>
  return (
    <TruncatedText text={items.map((r) => r.name).join(", ")} items={items.map((r) => ({ text: r.name, content: <RefAnchor column={column} at={at} target={r} text={r.name} /> }))}>
      <span>
        {items.map((r, i) => (
          <Fragment key={i}>
            {i > 0 && ", "}
            <RefAnchor column={column} at={at} target={r} text={r.name} />
          </Fragment>
        ))}
      </span>
    </TruncatedText>
  )
}

/** Run locally, the hub is the local store: no cluster to explore, and no Namespaces in it. */
const isLocalStore = (cluster: string | undefined) => LOCAL_MODE && cluster === HUB_CLUSTER

/**
 * A cluster by its environment, opening its Explore screen: only its cells read the Clusters, not every
 * cell of a table.
 */
function ClusterCell({ name }: { name: string }) {
  const envs = useClusterEnvironments()
  const badge = <ClusterBadge name={name} environment={envs[name]} />
  if (isLocalStore(name)) return badge
  return (
    <Link to={paths.explore(name)} title={`Explore ${name}`} className="rounded-sm text-foreground underline-offset-4 hover:text-primary hover:underline">
      {badge}
    </Link>
  )
}

/** A namespace, opening its Namespace on the row's cluster (`at`'s: the row's, or the object a detail row is of). */
function NamespaceCell({ name, at }: { name: string; at: ClusterObject }) {
  if (!at.$cluster || isLocalStore(at.$cluster)) return <TruncatedText text={name} />
  return (
    <TruncatedText text={name}>
      {linkTo(paths.object({ cluster: at.$cluster, group: "", version: "v1", resource: "namespaces", name }), name)}
    </TruncatedText>
  )
}

/**
 * Renders one column of one object, according to the column's format. `owner` is the object a `detail`
 * row is an item of (a route of an IngressRoute): the cluster and namespace its references are in.
 */
export function CellValue({ column, obj, type, objectHref, owner }: { column: Column; obj: ClusterObject | K8sObject; type?: TypeRef; objectHref?: ObjectHref; owner?: ClusterObject }) {
  const value = columnValue(column, obj)
  const empty = value === undefined || value === null || value === ""
  switch (column.format) {
    case "status":
      return <StatusBadge value={empty ? undefined : String(value)} intents={column.intents} />
    case "duration":
      return empty ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums whitespace-nowrap">{formatDuration(Number(value) * 1000)}</span>
    case "cron":
      return empty ? <span className="text-muted-foreground">—</span> : <CronText expression={String(value)} />
    case "nextRun":
    case "age":
      return <Age timestamp={empty ? undefined : String(value)} />
    case "labels":
      return <LabelChips labels={value as Record<string, string>} />
    case "cluster":
      return empty ? <span className="text-muted-foreground">—</span> : <ClusterCell name={String(value)} />
    case "namespace":
      return empty ? <span className="text-muted-foreground">—</span> : <NamespaceCell name={String(value)} at={owner ?? (obj as ClusterObject)} />
    case "link": {
      // A `[*]` path over nothing (a route with no middlewares) is an empty list.
      if (empty || (Array.isArray(value) && !value.length)) return <span>—</span>
      if (column.ref) return <RefLink column={column} obj={obj} at={owner ?? (obj as ClusterObject)} text={String(value)} />
      // A list (a list field, or a `[*]` path) links each item, comma separated.
      if (Array.isArray(value) && column.link && column.link !== "$detail") {
        const items = value.filter((v) => v != null && v !== "").map(String)
        if (!items.length) return <span>—</span>
        const links = items.map((item) => ({ text: item, content: linkTo(columnHref(column, obj as ClusterObject, type, objectHref, item)!, item) }))
        return (
          <TruncatedText text={items.join(", ")} items={links}>
            <span>
              {links.map((link, i) => (
                <Fragment key={i}>
                  {i > 0 && ", "}
                  {link.content}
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
      const list = Array.isArray(value) ? value.filter((v) => v != null && v !== "").map(String) : undefined
      const text = list ? list.join(", ") : empty ? "" : String(value)
      const items = list?.map((v) => ({ text: v, content: <span className="font-mono">{v}</span> }))
      return text ? <TruncatedText text={text} items={items} className="font-mono text-xs" /> : <span className="text-muted-foreground">—</span>
    }
    default: {
      // A `[*]` path yields a hole for each item without the field: they aren't values.
      const list = Array.isArray(value) ? value.filter((v) => v !== undefined && v !== null && v !== "") : undefined
      if (empty || (list && !list.length)) return <span className="text-muted-foreground">—</span>
      // A list of plain values reads as a list: `pg_read_all_data, pg_monitor`.
      if (list && list.every((v) => typeof v !== "object")) return <TruncatedText text={list.join(", ")} items={list.map((v) => ({ text: String(v) }))} />
      if (typeof value === "object") return <span className="font-mono text-xs">{JSON.stringify(value)}</span>
      return <TruncatedText text={String(value)} />
    }
  }
}
