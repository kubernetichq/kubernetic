import { Fragment, type ReactNode } from "react"
import { Link } from "react-router"
import { HUB_CLUSTER, LOCAL_MODE, type Column } from "@/api/idp"
import { useDiscovery } from "@/api/hooks"
import type { ClusterObject, K8sObject, ObjectRef, TypeRef } from "@/api/types"
import { Age } from "@/components/atoms/Age"
import { ClusterBadge } from "@/components/atoms/ClusterBadge"
import { CronText } from "@/components/atoms/CronText"
import { CountAge } from "@/components/atoms/CountAge"
import { LabelChips } from "@/components/atoms/LabelChips"
import { Quantity } from "@/components/atoms/Quantity"
import { RatioBoxes } from "@/components/atoms/RatioBoxes"
import { StatusBadge } from "@/components/atoms/StatusBadge"
import { TruncatedText } from "@/components/atoms/TruncatedText"
import { YesNo } from "@/components/atoms/YesNo"
import { nextRun } from "@/lib/cron"
import { displayStatus, formatDuration } from "@/lib/k8s"
import { getPath } from "@/lib/path"
import { pathValues, quantityOf } from "@/lib/quantity"
import { refAt, resolveReference, type ObjectReference } from "@/lib/reference"
import { ratioOf } from "@/lib/ratio"
import { paths } from "@/lib/routing"
import { shortImage, shortRevision, splitName } from "@/lib/shortText"
import { stateWord } from "@/lib/stateWord"
import { intentOf } from "@/lib/status"
import { hasTemplate, renderLink, renderString } from "@/lib/template"
import { cn } from "@/lib/utils"
import { matchesWhere } from "@/lib/where"
import { UsedOfCell } from "@/components/molecules/UsedOfCell"
import { ContainerStates } from "./ContainerStates"
import { ObjectStatus } from "./ObjectStatus"
import { useClusterEnvironments } from "./useClusterEnvironments"

/** What runs on a schedule but won't: its next run is none. */
const NOT_RUNNING = new Set(["Paused", "Suspended", "Stopped", "FailedValidation"])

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
    if (!v || NOT_RUNNING.has(displayStatus(obj as K8sObject) ?? "")) return undefined
    // Of several schedules, the first to come.
    const zone = zoneOf(column, obj)
    const times = [v].flat().flatMap((s) => nextRun(String(s), undefined, zone) ?? [])
    return times.length ? new Date(Math.min(...times)).toISOString() : undefined
  }
  return v
}

/** One schedule, or each of several. */
function CronCell({ schedules, zone }: { schedules: string[]; zone?: string }) {
  if (!schedules.length) return <span className="text-muted-foreground">-</span>
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3">
      {schedules.map((s, i) => (
        <CronText key={i} expression={s} zone={zone} />
      ))}
    </span>
  )
}

/** The time zone a schedule's column says it is in. */
const zoneOf = (column: Column, obj: unknown) => (getPath(obj, column.zone) as string | undefined) || undefined

function rawValue(column: Column, obj: unknown): unknown {
  if (column.cases) {
    const value = column.cases.find((c) => matchesWhere(obj, c.when))?.value
    return value !== undefined && hasTemplate(value) ? renderString(value, obj) : value
  }
  if (column.template !== undefined) return renderString(column.template, obj)
  return column.path?.includes("[*]") ? pathValues(obj, column.path) : getPath(obj, column.path)
}

export function columnText(column: Column, obj: unknown): string {
  const value = columnValue(column, obj)
  // A `[*]` path yields a hole for each item without the field: all holes is no value.
  const v = Array.isArray(value) && value.every((x) => x === undefined || x === null || x === "") ? undefined : value
  return v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)
}

/** A value of a column as its cell says it: a True under Ready is `Ready`, a yes or no `Yes` or `No`. What is ticked to filter by reads so too. */
export function valueText(column: Column, value: string): string {
  if (column.format === "status") return stateWord(column.header, value) ?? value
  if (column.format === "boolean") return /^true$/i.test(value) ? "Yes" : /^false$/i.test(value) ? "No" : value
  return value
}

/** The values of an `image` or a `revision` cell: a list's, or those the API server prints in one (`a,b`). */
const shortItems = (text: string) => text.split(",").map((t) => t.trim()).filter(Boolean)

/** What an `image` or a `revision` column shows of its text, which is what it sorts by; any other's is as it is. */
export function shownText(column: Column, text: string): string {
  const short = column.format === "image" ? shortImage : column.format === "revision" ? shortRevision : undefined
  return short ? shortItems(text).map(short).join(", ") : text
}

/** An image or a revision, by its short form; all of it on hover, each of several. */
function ShortCell({ column, text }: { column: Column; text: string }) {
  const items = shortItems(text)
  const shown = shownText(column, text)
  if (!items.length) return <span className="text-muted-foreground">-</span>
  return (
    <span className="inline-flex max-w-full align-baseline">
      <TruncatedText text={text} shortened={shown !== text} items={items.length > 1 ? items.map((v) => ({ text: v, content: <span className="font-mono">{v}</span> })) : undefined} className={cn("min-w-0 font-mono text-xs", quiet(text))}>
        <span>{shown}</span>
      </TruncatedText>
    </span>
  )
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
function linkTo(href: string, text: string, content: ReactNode = text) {
  if (/^https?:/.test(href)) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">
        {content}
      </a>
    )
  }
  return (
    <Link to={href} className="font-medium text-foreground underline-offset-4 hover:text-primary hover:underline">
      {content}
    </Link>
  )
}

/**
 * What a reference names, opened: its type is the cluster's of `at` (the row's object), found by kind, or
 * the column's `refType` where it names none; `at`'s namespace stands in for one left out. Plain text while
 * the cluster serves no such kind.
 */
function RefAnchor({ column, at, target, text }: { column: Column; at: ClusterObject; target: ObjectReference | undefined; text: string }) {
  const discovery = useDiscovery(at.$cluster)
  const ref = resolveReference(discovery.data, at, target, column.refType)
  if (!ref) return <span className="font-mono text-xs">{text}</span>
  return (
    <Link to={paths.object(ref)} className="font-mono text-xs font-medium text-foreground underline-offset-4 hover:text-primary hover:underline">
      {text}
    </Link>
  )
}

/** A status that is another object's (a Pipeline's last run's), opening it: the plain badge while the cluster serves no such kind. */
function StatusLink({ column, obj, at, value }: { column: Column; obj: K8sObject; at: ClusterObject; value: string }) {
  const discovery = useDiscovery(at.$cluster)
  const found = refAt(obj, column.ref)
  const ref = resolveReference(discovery.data, at, typeof found === "string" ? { name: found } : (found as ObjectReference | undefined), column.refType)
  const badge = <StatusBadge value={value} intents={column.intents} />
  if (!ref) return badge
  return (
    <Link to={paths.object(ref)} title={`Open ${ref.name}`} className="inline-flex max-w-full rounded-full align-middle ring-foreground/25 hover:ring-1 focus-visible:ring-2">
      {badge}
    </Link>
  )
}

/** An object's own name, what was generated on its end fainter: `payments-api`-7gvx8jt9rp-dbjf5. */
function objectName(obj: K8sObject): ReactNode {
  const [given, generated] = splitName(obj)
  if (!generated) return given
  return (
    <>
      {given}
      <span className="opacity-55">{generated}</span>
    </>
  )
}

/** What a column's `ref` names: one reference, or a list of them, each linked by its name. */
function RefLink({ column, obj, at, text }: { column: Column; obj: K8sObject; at: ClusterObject; text: string }) {
  const apart = getPath(obj, column.refType?.namespace || undefined)
  const namespace = column.refType?.namespace && typeof apart === "string" ? apart : undefined
  // A name alone is a reference too, to the column's `refType`.
  const reference = (r: unknown) => {
    const ref = typeof r === "string" ? { name: r } : (r as ObjectReference | undefined)
    return ref && namespace && !ref.namespace ? { ...ref, namespace } : ref
  }
  const found = refAt(obj, column.ref)
  const refs = Array.isArray(found) ? found.map(reference) : reference(found)
  if (!Array.isArray(refs)) {
    return (
      <TruncatedText text={text}>
        <RefAnchor column={column} at={at} target={refs as ObjectReference | undefined} text={text} />
      </TruncatedText>
    )
  }
  const items = (refs as (ObjectReference | undefined)[]).filter((r): r is ObjectReference & { name: string } => !!r?.name)
  if (!items.length) return <span className="text-muted-foreground">-</span>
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
  // A name that is no Cluster's here (Argo CD's `in-cluster`, or its own for one) opens nothing.
  const known = Object.keys(envs)
  if (isLocalStore(name) || (known.length > 0 && !known.includes(name))) return badge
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

/** What a printed cell says for nothing, or none: kept quiet, so the values that say something stand out. */
const QUIET = new Set(["0", "<none>", "<unset>", "<unknown>"])
const quiet = (text: string) => (QUIET.has(text) ? "text-muted-foreground" : undefined)

/** A row's object, to ask for it whole. */
const refOfRow = (o: ClusterObject, t: TypeRef): ObjectRef => ({ cluster: o.$cluster, group: t.group, version: t.version, resource: t.resource, namespace: o.metadata?.namespace, name: o.metadata?.name })

/** Ready of wanted, as boxes, what isn't ready coloured by the row's status; a value that is no ratio as it is. */
function RatioCell({ column, obj, type, text }: { column: Column; obj: ClusterObject | K8sObject; type?: TypeRef; text: string }) {
  const ratio = ratioOf(text)
  if (!ratio) return <TruncatedText text={text} className={quiet(text)} />
  const at = obj as ClusterObject
  // A pod's boxes are containers to name; rendered, and so asked for, only while the tooltip is open.
  const containers = type && at.$cluster && obj.kind === "Pod"
  return (
    <RatioBoxes
      {...ratio}
      of={column.header.toLowerCase()}
      intent={intentOf(displayStatus(obj), column.intents)}
      details={containers ? <ContainerStates pod={at} podRef={refOfRow(at, type)} /> : undefined}
    />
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
    case "ratio":
      return empty ? <span className="text-muted-foreground">-</span> : <RatioCell column={column} obj={obj} type={type} text={String(value)} />
    case "countAge":
      return empty ? <span className="text-muted-foreground">-</span> : <CountAge text={String(value)} printedAt={(obj as ClusterObject).$printedAt} />
    case "boolean":
      return <YesNo value={value} />
    case "status":
      // A CRD's "Ready" may print how many are, not whether it is.
      if (!column.ref && ratioOf(value)) return <RatioCell column={column} obj={obj} type={type} text={String(value)} />
      if (column.ref && !empty) return <StatusLink column={column} obj={obj} at={owner ?? (obj as ClusterObject)} value={String(value)} />
      if (empty || column.cases || column.template) return <StatusBadge value={empty ? undefined : valueText(column, String(value))} intent={intentOf(value, column.intents)} />
      return <ObjectStatus value={String(value)} label={valueText(column, String(value))} intents={column.intents} obj={obj} objRef={type && refOfRow(obj as ClusterObject, type)} path={column.path} />
    case "duration":
      return empty ? <span className="text-muted-foreground">-</span> : <span className="tabular-nums whitespace-nowrap">{formatDuration(Number(value) * 1000)}</span>
    case "cron":
      return empty ? <span className="text-muted-foreground">-</span> : <CronCell schedules={[value].flat().map(String)} zone={zoneOf(column, obj)} />
    case "nextRun":
    case "age":
      return <Age timestamp={empty ? undefined : String(value)} />
    case "labels":
      return <LabelChips labels={value as Record<string, string>} />
    case "cluster":
      return empty ? <span className="text-muted-foreground">-</span> : <ClusterCell name={String(value)} />
    case "namespace":
      return empty ? <span className="text-muted-foreground">-</span> : <NamespaceCell name={String(value)} at={owner ?? (obj as ClusterObject)} />
    case "link": {
      // A `[*]` path over nothing (a route with no middlewares) is an empty list.
      if (empty || (Array.isArray(value) && !value.length)) return <span>-</span>
      if (column.ref) return <RefLink column={column} obj={obj} at={owner ?? (obj as ClusterObject)} text={String(value)} />
      // A list (a list field, or a `[*]` path) links each item, comma separated.
      if (Array.isArray(value) && column.link && column.link !== "$detail") {
        const items = value.filter((v) => v != null && v !== "").map(String)
        if (!items.length) return <span>-</span>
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
      return href ? <TruncatedText text={text}>{linkTo(href, text, column.path === "metadata.name" && typeof value === "string" ? objectName(obj) : text)}</TruncatedText> : <TruncatedText text={text} />
    }
    case "bytes":
    case "cpu":
    case "number": {
      // A list (a `[*]` path, e.g. every container's request) reads as its sum.
      const q = Array.isArray(value) ? quantityOf(value) : value
      const [part, whole] = column.of ? [quantityOf(value), quantityOf([column.of].flat().flatMap((p) => pathValues(obj, p)))] : []
      if (part !== undefined && whole) return <UsedOfCell used={part} total={whole} exact={String(q)} unit={column.format} sortsBy="used" align={column.align ?? "left"} />
      if (column.format === "number") return empty || typeof q === "object" ? <span className="text-muted-foreground">-</span> : <TruncatedText text={String(q)} className={quiet(String(q))} />
      return q === undefined || q === null || q === "" || typeof q === "object" ? <span className="text-muted-foreground">-</span> : <Quantity value={q as string | number} unit={column.format} />
    }
    case "image":
    case "revision":
      return <ShortCell column={column} text={(Array.isArray(value) ? value.filter((v) => v != null && v !== "") : empty ? [] : [value]).join(",")} />
    case "mono": {
      const list = Array.isArray(value) ? value.filter((v) => v != null && v !== "").map(String) : undefined
      const text = list ? list.join(", ") : empty ? "" : String(value)
      const items = list?.map((v) => ({ text: v, content: <span className="font-mono">{v}</span> }))
      if (!text) return <span className="text-muted-foreground">-</span>
      return (
        // What truncates has no baseline: this gives it the one of its text, which is smaller than the text beside it.
        <span className="inline-flex max-w-full align-baseline">
          <TruncatedText text={text} items={items} className={cn("min-w-0 font-mono text-xs", quiet(text))} />
        </span>
      )
    }
    default: {
      // A `[*]` path yields a hole for each item without the field: they aren't values.
      const list = Array.isArray(value) ? value.filter((v) => v !== undefined && v !== null && v !== "") : undefined
      if (empty || (list && !list.length)) return <span className="text-muted-foreground">-</span>
      // A list of plain values reads as a list: `pg_read_all_data, pg_monitor`.
      if (list && list.every((v) => typeof v !== "object")) return <TruncatedText text={list.join(", ")} items={list.map((v) => ({ text: String(v) }))} />
      if (typeof value === "object") return <span className="font-mono text-xs">{JSON.stringify(value)}</span>
      if (typeof value === "boolean") return <YesNo value={value} />
      return <TruncatedText text={String(value)} className={quiet(String(value))} />
    }
  }
}
