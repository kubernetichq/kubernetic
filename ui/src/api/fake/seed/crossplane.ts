// Crossplane v2 on the hub: the platform team offers two APIs in
// `platform.acme.io`, KubernetesCluster and Bucket, each with a Composition per
// cloud (a patch-and-transform pipeline over Upbound's GCP and AWS providers).
// The fleet's GKE and EKS clusters are KubernetesClusters in `infra-platform`
// (prod-eu predates Crossplane and was adopted); teams keep their buckets in
// their own `infra-<team>` namespace. Compositions are really rendered: the
// small engine below applies their patches and transforms, resolves the
// references between composed resources and fakes what the cloud reports back,
// both here and in the fake API server when someone creates or edits an XR.
//
// A few things are off so the UI has something to show: prod-us's node group
// can't be resized while one of its nodes is NotReady (EKS refuses updates to a
// degraded node group; Crossplane's Ready only says the resources exist, so the
// compositions' status-transformer step reports it on the XR as ResourcesSynced);
// storefront asked for an S3 bucket whose name another AWS account owns;
// payments asked for a GCS bucket encrypted with a KMS key in a project the
// storage service agent can't use; and a sandbox cluster is still being
// created, its node pool waiting for the cluster's ID.

import { parseApiVersion } from "@/lib/k8s"
import type { K8sObject, PrinterColumn } from "../../types"
import { makeEvent, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng, type Rng } from "../rand"
import { crd } from "./crds"
import type { ClusterSeed } from "./fleet"

export const CROSSPLANE_NS = "crossplane-system"
export const PLATFORM_GROUP = "platform.acme.io"
const PLATFORM_API = `${PLATFORM_GROUP}/v1alpha1`
export const EXTERNAL_NAME = "crossplane.io/external-name"
export const PAUSED = "crossplane.io/paused"
export const COMPOSITE_LABEL = "crossplane.io/composite"
export const RESOURCE_NAME = "crossplane.io/composition-resource-name"

// ---------------------------------------------------------------- packages

export interface PackageSeed {
  kind: "Provider" | "Function"
  name: string
  pkg: string
}

export const PACKAGES: PackageSeed[] = [
  { kind: "Provider", name: "upbound-provider-family-gcp", pkg: "xpkg.upbound.io/upbound/provider-family-gcp:v2.3.0" },
  { kind: "Provider", name: "upbound-provider-gcp-container", pkg: "xpkg.upbound.io/upbound/provider-gcp-container:v2.3.0" },
  { kind: "Provider", name: "upbound-provider-gcp-storage", pkg: "xpkg.upbound.io/upbound/provider-gcp-storage:v2.3.0" },
  { kind: "Provider", name: "upbound-provider-family-aws", pkg: "xpkg.upbound.io/upbound/provider-family-aws:v2.2.0" },
  { kind: "Provider", name: "upbound-provider-aws-eks", pkg: "xpkg.upbound.io/upbound/provider-aws-eks:v2.2.0" },
  { kind: "Provider", name: "upbound-provider-aws-iam", pkg: "xpkg.upbound.io/upbound/provider-aws-iam:v2.2.0" },
  { kind: "Provider", name: "upbound-provider-aws-s3", pkg: "xpkg.upbound.io/upbound/provider-aws-s3:v2.2.0" },
  { kind: "Provider", name: "crossplane-contrib-provider-upjet-github", pkg: "xpkg.upbound.io/crossplane-contrib/provider-upjet-github:v0.20.0" },
  { kind: "Function", name: "crossplane-contrib-function-patch-and-transform", pkg: "xpkg.crossplane.io/crossplane-contrib/function-patch-and-transform:v0.9.0" },
  { kind: "Function", name: "crossplane-contrib-function-auto-ready", pkg: "xpkg.crossplane.io/crossplane-contrib/function-auto-ready:v0.6.0" },
  { kind: "Function", name: "crossplane-contrib-function-status-transformer", pkg: "xpkg.crossplane.io/crossplane-contrib/function-status-transformer:v0.4.0" },
]

/** A package's active revision, which names its Deployment: `<package>-<12 hex>`. */
export function revisionOf(p: PackageSeed): string {
  const r = rng(p.pkg)
  return `${p.name}-${Array.from({ length: 12 }, () => "0123456789abcdef"[r.int(0, 15)]).join("")}`
}

// ---------------------------------------------------------------- conditions

type Condition = { type: string; status: string; reason: string; message?: string; lastTransitionTime: string }

const cond = (type: string, ok: boolean, reason: string, at: string, message?: string): Condition => ({ type, status: ok ? "True" : "False", reason, ...(message ? { message } : {}), lastTransitionTime: at })
export const synced = (at: string) => cond("Synced", true, "ReconcileSuccess", at)
export const syncError = (message: string, at: string) => cond("Synced", false, "ReconcileError", at, message)
export const paused = (at: string) => cond("Synced", false, "ReconcilePaused", at, "Reconciliation is paused via the pause annotation")
export const available = (at: string) => cond("Ready", true, "Available", at)
export const creating = (at: string, message?: string) => cond("Ready", false, "Creating", at, message)
/** Upjet's record of the last call to the cloud. */
export const asyncDone = (at: string) => [cond("LastAsyncOperation", true, "Success", at), cond("AsyncOperation", true, "Finished", at)]
export const asyncFailed = (message: string, at: string) => [cond("LastAsyncOperation", false, "ApplyFailure", at, message), cond("AsyncOperation", true, "Finished", at)]
export const asyncOngoing = (at: string) => [cond("AsyncOperation", false, "Ongoing", at)]

export const isTrue = (o: K8sObject | undefined, type: string) => !!o?.status?.conditions?.some((c: Condition) => c.type === type && c.status === "True")

/** Keeps a condition's transition time when its status hasn't changed. */
export function since(prev: Condition[] | undefined, next: Condition): Condition {
  const was = prev?.find((c) => c.type === next.type)
  return was && was.status === next.status && was.reason === next.reason ? { ...next, lastTransitionTime: was.lastTransitionTime } : next
}

// ---------------------------------------------------------------- kinds

const groupOf = (o: K8sObject) => parseApiVersion(o.apiVersion).group
/** A managed resource: an object an Upbound provider reconciles against a cloud API. */
export const isManaged = (o: K8sObject) => groupOf(o).endsWith(".m.upbound.io") && !["ClusterProviderConfig", "ProviderConfig", "ProviderConfigUsage"].includes(o.kind)
export const isPackage = (o: K8sObject) => groupOf(o) === "pkg.crossplane.io" && (o.kind === "Provider" || o.kind === "Function")
export const isComposite = (o: K8sObject, xrds: K8sObject[]) => xrds.some((x) => x.spec?.group === groupOf(o) && x.spec?.names?.kind === o.kind)
export const externalName = (o: K8sObject) => o.metadata.annotations?.[EXTERNAL_NAME] ?? o.metadata.name
export const eventSource = (o: K8sObject) => `${isManaged(o) ? "managed" : "composite"}/${o.kind.toLowerCase()}.${groupOf(o)}`

// ---------------------------------------------------------------- field paths

/** Crossplane's field paths: `a.b[0].c`, `metadata.annotations[crossplane.io/external-name]`. */
function tokens(path: string): (string | number)[] {
  return [...path.matchAll(/\[([^\]]+)\]|([^.[\]]+)/g)].map((m) => {
    if (m[2] !== undefined) return m[2]
    const k = m[1].replace(/^["']|["']$/g, "")
    return /^\d+$/.test(k) ? Number(k) : k
  })
}

export function getField(obj: unknown, path: string): unknown {
  let cur: unknown = obj
  for (const t of tokens(path)) {
    if (cur == null || typeof cur !== "object") return undefined
    cur = (cur as Record<string | number, unknown>)[t]
  }
  return cur
}

function setField(obj: unknown, path: string, value: unknown) {
  const ts = tokens(path)
  let cur = obj as Record<string | number, unknown>
  ts.forEach((t, i) => {
    if (i === ts.length - 1) {
      cur[t] = value
      return
    }
    if (cur[t] == null || typeof cur[t] !== "object") cur[t] = typeof ts[i + 1] === "number" ? [] : {}
    cur = cur[t] as Record<string | number, unknown>
  })
}

// ---------------------------------------------------------------- patch and transform

type Transform =
  | { type: "map"; map: Record<string, unknown> }
  | { type: "string"; string: { type: "Format"; fmt: string } | { type: "TrimPrefix" | "TrimSuffix"; trim: string } | { type: "Convert"; convert: "ToUpper" | "ToLower" } }
  | { type: "convert"; convert: { toType: "string" | "int64" | "bool" } }

interface Patch {
  type: "FromCompositeFieldPath" | "ToCompositeFieldPath" | "PatchSet"
  fromFieldPath?: string
  toFieldPath?: string
  transforms?: Transform[]
  patchSetName?: string
}

interface ComposedTemplate {
  name: string
  base: K8sObject
  patches?: Patch[]
}

interface Resources {
  apiVersion: "pt.fn.crossplane.io/v1beta1"
  kind: "Resources"
  patchSets?: { name: string; patches: Patch[] }[]
  resources: ComposedTemplate[]
}

function transform(value: unknown, transforms: Transform[] | undefined): unknown {
  let v = value
  for (const [i, t] of (transforms ?? []).entries()) {
    const fail = (msg: string) => {
      throw new Error(`transform at index ${i} returned error: ${msg}`)
    }
    switch (t.type) {
      case "map":
        if (!(String(v) in t.map)) fail(`key "${String(v)}" is not found in map`)
        v = t.map[String(v)]
        break
      case "string": {
        const s = t.string
        if (s.type === "Format") v = s.fmt.replace(/%[sdv]/, String(v))
        else if (s.type === "TrimPrefix") v = String(v).startsWith(s.trim) ? String(v).slice(s.trim.length) : String(v)
        else if (s.type === "TrimSuffix") v = String(v).endsWith(s.trim) ? String(v).slice(0, -s.trim.length) : String(v)
        else if (s.type === "Convert") v = s.convert === "ToUpper" ? String(v).toUpperCase() : String(v).toLowerCase()
        break
      }
      case "convert":
        if (t.convert.toType === "string") v = String(v)
        else if (t.convert.toType === "bool") v = v === true || v === "true"
        else {
          const n = Number.parseInt(String(v), 10)
          if (Number.isNaN(n)) fail(`cannot convert "${String(v)}" to int64`)
          v = n
        }
        break
    }
  }
  return v
}

/** The input of a Composition's patch-and-transform step. */
function resourcesOf(composition: K8sObject): Resources | undefined {
  return (composition.spec?.pipeline ?? []).find((s: { functionRef?: { name?: string } }) => s.functionRef?.name?.endsWith("function-patch-and-transform"))?.input
}

function expand(input: Resources, patches: Patch[] | undefined): Patch[] {
  return (patches ?? []).flatMap((p) => (p.type === "PatchSet" ? (input.patchSets?.find((s) => s.name === p.patchSetName)?.patches ?? []) : [p]))
}

/** Picks an XR's Composition the way Crossplane does: its ref, else its selector, else the XRD's default. */
export function selectComposition(xr: K8sObject, compositions: K8sObject[], xrd: K8sObject | undefined): K8sObject | undefined {
  const cp = xr.spec?.crossplane ?? {}
  const forType = compositions.filter((c) => c.spec?.compositeTypeRef?.kind === xr.kind && c.spec.compositeTypeRef.apiVersion === xr.apiVersion)
  if (cp.compositionRef?.name) return forType.find((c) => c.metadata.name === cp.compositionRef.name)
  const selector: Record<string, string> | undefined = cp.compositionSelector?.matchLabels
  if (selector) return forType.filter((c) => Object.entries(selector).every(([k, v]) => c.metadata.labels?.[k] === v)).sort((a, b) => a.metadata.name.localeCompare(b.metadata.name))[0]
  return forType.find((c) => c.metadata.name === xrd?.spec?.defaultCompositionRef?.name)
}

/**
 * Renders the resources a Composition composes for an XR: each template's base
 * with the XR's fields patched in, named `<xr>-<suffix>` (kept from `existing`
 * when the XR composed it before), labelled and owned by the XR. Throws with
 * Crossplane's message when a patch fails.
 */
export function compose(xr: K8sObject, composition: K8sObject, existing: K8sObject[], r: Rng): K8sObject[] {
  const input = resourcesOf(composition)
  if (!input) throw new Error(`cannot compose resources: Composition "${composition.metadata.name}" has no patch-and-transform step`)
  return input.resources.map((t) => {
    const mr = structuredClone(t.base)
    for (const [i, p] of expand(input, t.patches).entries()) {
      if (p.type !== "FromCompositeFieldPath" || !p.fromFieldPath) continue
      const v = getField(xr, p.fromFieldPath)
      if (v === undefined) continue
      try {
        setField(mr, p.toFieldPath ?? p.fromFieldPath, transform(v, p.transforms))
      } catch (e) {
        throw new Error(`cannot compose resources: pipeline step "patch-and-transform" returned a fatal result: cannot render composed resource "${t.name}": cannot apply the "FromCompositeFieldPath" patch at index ${i}: ${(e as Error).message}`)
      }
    }
    const prior = existing.find((o) => o.metadata.annotations?.[RESOURCE_NAME] === t.name && o.kind === mr.kind)
    const name = prior?.metadata.name ?? `${xr.metadata.name}-${r.hash(5)}`
    const m = mr.metadata ?? {}
    mr.metadata = {
      ...m,
      name,
      namespace: xr.metadata.namespace,
      labels: { ...m.labels, [COMPOSITE_LABEL]: xr.metadata.name },
      annotations: { [EXTERNAL_NAME]: name, ...m.annotations, [RESOURCE_NAME]: t.name },
      ownerReferences: [ownerRef(xr)],
    }
    return mr
  })
}

/** Writes what the composed resources report back into the XR (its `ToCompositeFieldPath` patches). */
function toComposite(xr: K8sObject, composition: K8sObject, composed: K8sObject[]) {
  const input = resourcesOf(composition)
  for (const t of input?.resources ?? []) {
    const mr = composed.find((o) => o.metadata.annotations?.[RESOURCE_NAME] === t.name)
    if (!mr) continue
    for (const p of expand(input!, t.patches)) {
      if (p.type !== "ToCompositeFieldPath" || !p.fromFieldPath) continue
      const v = getField(mr, p.fromFieldPath)
      if (v === undefined) continue
      try {
        setField(xr, p.toFieldPath ?? p.fromFieldPath, transform(v, p.transforms))
      } catch {
        // Crossplane skips an optional patch that fails.
      }
    }
  }
}

interface StatusHook {
  matchers: {
    type?: "AnyResourceMatchesAnyCondition" | "AllResourcesMatchAllConditions"
    resources: { name: string }[]
    conditions: { type: string; status?: string; reason?: string; message?: string }[]
  }[]
  setConditions: { target?: string; condition: { type: string; status: string; reason: string; message?: string } }[]
}

/** Go's RE2, as function-status-transformer uses it: named groups are `(?P<Name>…)`, and patterns match whole values. */
const re2 = (pattern: string) => new RegExp(`^(?:${pattern.replace(/\(\?P</g, "(?<")})$`, "s")

/**
 * The conditions a Composition's function-status-transformer step sets on the
 * XR: each hook whose matchers all match composed resources' conditions sets
 * its conditions, with `{{ .Group }}` filled from the regexes' named groups.
 */
function statusHooks(composition: K8sObject, composed: K8sObject[], at: string): Condition[] {
  const step = (composition.spec?.pipeline ?? []).find((p: { functionRef?: { name?: string } }) => p.functionRef?.name?.endsWith("function-status-transformer"))
  const out = new Map<string, Condition>()
  for (const hook of (step?.input?.statusConditionHooks ?? []) as StatusHook[]) {
    const groups: Record<string, string> = {}
    const matched = hook.matchers.every((m) => {
      const resources = composed.filter((o) => m.resources.some((r) => re2(r.name).test(o.metadata.annotations?.[RESOURCE_NAME] ?? "")))
      const matches = (o: K8sObject, c: StatusHook["matchers"][number]["conditions"][number]) =>
        (o.status?.conditions ?? []).some((x: Condition) => {
          if (x.type !== c.type || (c.status && x.status !== c.status) || (c.reason && !re2(c.reason).test(x.reason ?? ""))) return false
          if (!c.message) return true
          const found = re2(c.message).exec(x.message ?? "")
          if (found) Object.assign(groups, found.groups)
          return !!found
        })
      return m.type === "AnyResourceMatchesAnyCondition"
        ? resources.some((o) => m.conditions.some((c) => matches(o, c)))
        : resources.length > 0 && resources.every((o) => m.conditions.every((c) => matches(o, c)))
    })
    if (!matched) continue
    for (const { condition: c } of hook.setConditions) {
      const message = c.message?.replace(/\{\{\s*\.(\w+)\s*\}\}/g, (_, k: string) => groups[k] ?? "")
      out.set(c.type, cond(c.type, c.status === "True", c.reason, at, message))
    }
  }
  return [...out.values()]
}

/**
 * An XR's status: what its resources reported, Synced, Ready once all of them
 * are (function-auto-ready), and whatever its status-transformer step sets.
 */
export function compositeStatus(xr: K8sObject, composition: K8sObject, composed: K8sObject[], at: string): Record<string, unknown> {
  const prev: Condition[] | undefined = xr.status?.conditions
  const scratch: K8sObject = { ...xr, status: { ...xr.status, conditions: undefined } }
  toComposite(scratch, composition, composed)
  const unready = composed.filter((o) => !isTrue(o, "Ready")).map((o) => o.metadata.annotations?.[RESOURCE_NAME] ?? o.metadata.name).sort()
  const ready = unready.length ? creating(at, `Unready resources: ${unready.join(", ")}`) : available(at)
  return { ...scratch.status, conditions: [since(prev, synced(at)), since(prev, ready), ...statusHooks(composition, composed, at).map((c) => since(prev, c))] }
}

export const resourceRef = (o: K8sObject) => ({ apiVersion: o.apiVersion, kind: o.kind, name: o.metadata.name })

// ---------------------------------------------------------------- references

/** Fields a composed resource fills by selecting a sibling, and which of the sibling's fields it reads. */
const REFERENCES: Record<string, { kind: string; field: string; from: string }> = {
  bucketSelector: { kind: "Bucket", field: "bucket", from: EXTERNAL_NAME },
  clusterSelector: { kind: "Cluster", field: "cluster", from: "status.atProvider.id" },
  clusterNameSelector: { kind: "Cluster", field: "clusterName", from: EXTERNAL_NAME },
  roleArnSelector: { kind: "Role", field: "roleArn", from: "status.atProvider.arn" },
  nodeRoleArnSelector: { kind: "Role", field: "nodeRoleArn", from: "status.atProvider.arn" },
  roleSelector: { kind: "Role", field: "role", from: EXTERNAL_NAME },
}

/**
 * Resolves `…Selector`s among the resources the same XR composed, writing the
 * value and a `…Ref` into `forProvider`, as Crossplane does. Returns why a
 * reference can't be resolved yet, in Crossplane's words.
 */
export function resolveReferences(mr: K8sObject, siblings: K8sObject[]): string | undefined {
  const fp = mr.spec?.forProvider
  if (!fp) return undefined
  const owner = mr.metadata.ownerReferences?.find((o) => o.controller)?.uid
  for (const [selector, ref] of Object.entries(REFERENCES)) {
    const sel = fp[selector]
    if (!sel) continue
    const Field = ref.field[0].toUpperCase() + ref.field.slice(1)
    const target = siblings.find(
      (o) =>
        o !== mr &&
        o.kind === ref.kind &&
        (!sel.matchControllerRef || o.metadata.ownerReferences?.some((x) => x.controller && x.uid === owner)) &&
        Object.entries(sel.matchLabels ?? {}).every(([k, v]) => o.metadata.labels?.[k] === v),
    )
    if (!target) return `mg.Spec.ForProvider.${Field}: no resources matched selector`
    const value = ref.from === EXTERNAL_NAME ? externalName(target) : getField(target, ref.from)
    if (!value) return `mg.Spec.ForProvider.${Field}: referenced field was empty (referenced resource may not yet be ready)`
    fp[ref.field] = value
    fp[`${ref.field}Ref`] = { name: target.metadata.name }
  }
  return undefined
}

// ---------------------------------------------------------------- the clouds

const GCP_PROJECTS = { production: "acme-prod", staging: "acme-staging", development: "acme-dev" }
const AWS_CONFIGS = { production: "aws-prod", staging: "aws-staging", development: "aws-dev" }
export const AWS_ACCOUNTS: Record<string, string> = { "aws-prod": "311462240178", "aws-staging": "529873610045", "aws-dev": "740219385562" }
const S3_ZONES: Record<string, string> = { "us-east-1": "Z3AQBSTGFYJSTF", "eu-west-1": "Z1BKCTXD74EZPE" }

/** S3 bucket names another AWS account already owns. */
const TAKEN_BUCKETS = new Set(["acme-storefront-media-us", "acme-backups", "acme-assets", "acme-logs", "acme-media"])

const S3_CALLS: Record<string, [string, string]> = {
  BucketVersioning: ["S3 Bucket Versioning", "PutBucketVersioning"],
  BucketPublicAccessBlock: ["S3 Bucket Public Access Block", "PutPublicAccessBlock"],
  BucketServerSideEncryptionConfiguration: ["S3 Bucket Server-side Encryption Configuration", "PutBucketEncryption"],
}

const hex = (r: Rng, n: number, chars = "0123456789abcdef") => Array.from({ length: n }, () => chars[r.int(0, chars.length - 1)]).join("")
const requestIds = (r: Rng) => `RequestID: ${hex(r, 16, "0123456789ABCDEF")}, HostID: ${hex(r, 76, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/")}=`

/**
 * Why creating this resource in its cloud fails, as upjet reports it, or
 * nothing. S3 bucket names are global and some are taken (and the bucket's
 * settings then can't be written either); a GCS bucket can only use a KMS key in
 * its own project, where the storage service agent has been granted it.
 */
export function createFailure(mr: K8sObject, r: Rng): string | undefined {
  const fail = (e: string) => `create failed: async create failed: failed to create the resource: [{0 ${e}  []}]`
  const g = groupOf(mr)
  const fp = mr.spec?.forProvider ?? {}
  if (g === "s3.aws.m.upbound.io") {
    const name = externalName(mr)
    if (mr.kind === "Bucket" && TAKEN_BUCKETS.has(name)) return fail(`creating S3 Bucket (${name}): operation error S3: CreateBucket, https response error StatusCode: 409, ${requestIds(r)}, BucketAlreadyExists: `)
    const call = S3_CALLS[mr.kind]
    if (call && TAKEN_BUCKETS.has(fp.bucket)) return fail(`creating ${call[0]} (${fp.bucket}): operation error S3: ${call[1]}, https response error StatusCode: 403, ${requestIds(r)}, api error AccessDenied: Access Denied`)
  }
  if (g === "storage.gcp.m.upbound.io" && mr.kind === "Bucket") {
    const key: string | undefined = fp.encryption?.defaultKmsKeyName
    if (key && !key.startsWith(`projects/${mr.spec?.providerConfigRef?.name}/`)) {
      return fail("googleapi: Error 403: Permission denied on Cloud KMS key. Please ensure that your Cloud Storage service account has been authorized to use this key., forbidden")
    }
  }
  return undefined
}

/** How long the cloud takes to create each kind, in the fake server. */
export function createMs(mr: K8sObject): number {
  return { Cluster: 9000, NodePool: 5000, NodeGroup: 6000 }[mr.kind] ?? 2000
}

/**
 * What the provider observes once the resource exists: `forProvider` echoed
 * back, plus the IDs, ARNs and endpoints the cloud assigns. Values the cloud
 * assigned before (`prev`) stay.
 */
export function observe(mr: K8sObject, r: Rng, prev?: Record<string, unknown>): Record<string, unknown> {
  const fp = structuredClone(mr.spec?.forProvider ?? {})
  for (const k of Object.keys(fp)) if (k.endsWith("Selector") || k.endsWith("Ref")) delete fp[k]
  const name = externalName(mr)
  const pc: string = mr.spec?.providerConfigRef?.name ?? ""
  const account = AWS_ACCOUNTS[pc] ?? AWS_ACCOUNTS["aws-prod"]
  const region: string = fp.region
  let extra: Record<string, unknown> = {}
  switch (`${groupOf(mr)}/${mr.kind}`) {
    case "storage.gcp.m.upbound.io/Bucket":
      extra = { id: name, project: pc, selfLink: `https://www.googleapis.com/storage/v1/b/${name}`, url: `gs://${name}` }
      break
    case "container.gcp.m.upbound.io/Cluster":
      extra = {
        id: `projects/${pc}/locations/${fp.location}/clusters/${name}`,
        project: pc,
        endpoint: `34.${r.int(2, 254)}.${r.int(2, 254)}.${r.int(2, 254)}`,
        masterVersion: `${fp.minMasterVersion}.${r.int(1, 6)}-gke.${r.int(1000, 1400)}000`,
        selfLink: `https://container.googleapis.com/v1/projects/${pc}/locations/${fp.location}/clusters/${name}`,
        servicesIpv4Cidr: "10.96.0.0/20",
        status: "RUNNING",
      }
      break
    case "container.gcp.m.upbound.io/NodePool":
      extra = {
        id: `${fp.cluster}/nodePools/${name}`,
        version: prev?.version,
        instanceGroupUrls: [`https://www.googleapis.com/compute/v1/projects/${pc}/zones/${fp.location}-b/instanceGroupManagers/gke-${name}-${hex(r, 8)}-grp`],
      }
      break
    case "eks.aws.m.upbound.io/Cluster":
      extra = {
        id: name,
        arn: `arn:aws:eks:${region}:${account}:cluster/${name}`,
        endpoint: `https://${hex(r, 32, "0123456789ABCDEF")}.gr7.${region}.eks.amazonaws.com`,
        platformVersion: "eks.14",
        status: "ACTIVE",
      }
      break
    case "eks.aws.m.upbound.io/NodeGroup":
      extra = { id: `${fp.clusterName}:${name}`, arn: `arn:aws:eks:${region}:${account}:nodegroup/${fp.clusterName}/${name}/${hex(r, 8)}-${hex(r, 4)}-${hex(r, 4)}-${hex(r, 4)}-${hex(r, 12)}`, status: "ACTIVE" }
      break
    case "iam.aws.m.upbound.io/Role":
      extra = { id: name, arn: `arn:aws:iam::${account}:role/${name}`, uniqueId: `AROA${hex(r, 17, "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")}` }
      break
    case "iam.aws.m.upbound.io/RolePolicyAttachment":
      extra = { id: `${fp.role}-${hex(r, 26, "0123456789")}` }
      break
    case "s3.aws.m.upbound.io/Bucket":
      extra = { id: name, arn: `arn:aws:s3:::${name}`, bucketDomainName: `${name}.s3.amazonaws.com`, bucketRegionalDomainName: `${name}.s3.${region}.amazonaws.com`, hostedZoneId: S3_ZONES[region] ?? "Z3AQBSTGFYJSTF" }
      break
    default:
      extra = { id: fp.bucket ?? name }
  }
  const out: Record<string, unknown> = { ...fp, ...extra }
  for (const k of ["endpoint", "arn", "uniqueId", "masterVersion", "instanceGroupUrls"]) if (prev?.[k] !== undefined) out[k] = prev[k]
  return out
}

// ---------------------------------------------------------------- the platform's APIs

const envEnum = { type: "string", enum: ["production", "staging", "development"], description: "Picks the cloud project or account." }

function xrd(kind: string, plural: string, spec: Record<string, unknown>, required: string[], status: Record<string, unknown>, columns: PrinterColumn[], defaultComposition: string): K8sObject {
  return {
    apiVersion: "apiextensions.crossplane.io/v2",
    kind: "CompositeResourceDefinition",
    metadata: { name: `${plural}.${PLATFORM_GROUP}` },
    spec: {
      group: PLATFORM_GROUP,
      names: { kind, plural },
      scope: "Namespaced",
      defaultCompositionRef: { name: defaultComposition },
      versions: [
        {
          name: "v1alpha1",
          served: true,
          referenceable: true,
          additionalPrinterColumns: columns,
          schema: { openAPIV3Schema: { type: "object", properties: { spec: { type: "object", required, properties: spec }, status: { type: "object", properties: status } } } },
        },
      ],
    },
  }
}

function platformXrds(): K8sObject[] {
  return [
    xrd(
      "KubernetesCluster",
      "kubernetesclusters",
      {
        environment: envEnum,
        region: { type: "string", description: "GCP or AWS region, e.g. europe-west1 or us-east-1." },
        version: { type: "string", description: "Kubernetes minor version, e.g. \"1.33\"." },
        nodes: {
          type: "object",
          required: ["instanceType", "count"],
          properties: {
            pool: { type: "string", default: "default-pool" },
            instanceType: { type: "string" },
            count: { type: "integer", minimum: 1, maximum: 50 },
          },
        },
      },
      ["environment", "region", "version", "nodes"],
      { endpoint: { type: "string" }, version: { type: "string" }, nodes: { type: "integer" } },
      [
        { name: "Region", type: "string", jsonPath: ".spec.region" },
        { name: "Version", type: "string", jsonPath: ".status.version" },
        { name: "Endpoint", type: "string", jsonPath: ".status.endpoint", priority: 1 },
      ],
      "kubernetescluster-gke",
    ),
    xrd(
      "Bucket",
      "buckets",
      {
        environment: envEnum,
        location: { type: "string", enum: ["eu", "us"] },
        versioning: { type: "boolean", default: true },
        encryptionKey: { type: "string", description: "A customer-managed KMS key. Omitted: the cloud's own keys." },
      },
      ["environment", "location"],
      { url: { type: "string" }, arn: { type: "string" } },
      [
        { name: "Location", type: "string", jsonPath: ".spec.location" },
        { name: "URL", type: "string", jsonPath: ".status.url" },
      ],
      "bucket-gcp",
    ),
  ]
}

/** The CRD Crossplane serves an XRD's composite resources with. */
export function xrdCrd(x: K8sObject): K8sObject {
  const v = x.spec.versions[0]
  const obj = crd(x.spec.group, v.name, x.spec.names.kind, x.spec.names.plural, x.spec.scope ?? "Namespaced", {
    categories: ["composite"],
    columns: [
      { name: "Synced", type: "string", jsonPath: '.status.conditions[?(@.type=="Synced")].status' },
      { name: "Ready", type: "string", jsonPath: '.status.conditions[?(@.type=="Ready")].status' },
      { name: "Composition", type: "string", jsonPath: ".spec.crossplane.compositionRef.name" },
      ...(v.additionalPrinterColumns ?? []),
      { name: "Age", type: "date", jsonPath: ".metadata.creationTimestamp" },
    ],
  })
  if (x.metadata.uid) obj.metadata.ownerReferences = [ownerRef(x)]
  return obj
}

export const xrdStatus = (x: K8sObject, at: string) => ({
  conditions: [cond("Established", true, "WatchingCompositeResource", at)],
  controllers: { compositeResourceType: { apiVersion: `${x.spec.group}/${x.spec.versions[0].name}`, kind: x.spec.names.kind } },
})

// ---------------------------------------------------------------- compositions

const EXT = `metadata.annotations[${EXTERNAL_NAME}]`
const from = (fromFieldPath: string, toFieldPath: string, ...transforms: Transform[]): Patch => ({ type: "FromCompositeFieldPath", fromFieldPath, toFieldPath, ...(transforms.length ? { transforms } : {}) })
const to = (fromFieldPath: string, toFieldPath: string, ...transforms: Transform[]): Patch => ({ type: "ToCompositeFieldPath", fromFieldPath, toFieldPath, ...(transforms.length ? { transforms } : {}) })
const patchSet = (patchSetName: string): Patch => ({ type: "PatchSet", patchSetName })
const map = (m: Record<string, unknown>): Transform => ({ type: "map", map: m })
const fmt = (f: string): Transform => ({ type: "string", string: { type: "Format", fmt: f } })
const trimPrefix = (trim: string): Transform => ({ type: "string", string: { type: "TrimPrefix", trim } })
const asString: Transform = { type: "convert", convert: { toType: "string" } }

const gcp = (group: string, kind: string, forProvider: Record<string, unknown>): K8sObject => ({
  apiVersion: `${group}.gcp.m.upbound.io/v1beta1`,
  kind,
  metadata: {} as K8sObject["metadata"],
  spec: { forProvider, providerConfigRef: { kind: "ClusterProviderConfig", name: "acme-prod" } },
})
const aws = (group: string, kind: string, forProvider: Record<string, unknown>, labels?: Record<string, string>): K8sObject => ({
  apiVersion: `${group}.aws.m.upbound.io/v1beta1`,
  kind,
  metadata: (labels ? { labels } : {}) as K8sObject["metadata"],
  spec: { forProvider, providerConfigRef: { kind: "ClusterProviderConfig", name: "aws-prod" } },
})
const assumeRole = (service: string) =>
  JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: service }, Action: "sts:AssumeRole" }] }, null, 2)
const controlled = { matchControllerRef: true }

function composition(name: string, kind: string, provider: string, description: string, input: Omit<Resources, "apiVersion" | "kind">): K8sObject {
  return {
    apiVersion: "apiextensions.crossplane.io/v1",
    kind: "Composition",
    metadata: { name, labels: { provider, [`${PLATFORM_GROUP}/api`]: kind.toLowerCase() }, annotations: { [`${PLATFORM_GROUP}/description`]: description } },
    spec: {
      compositeTypeRef: { apiVersion: PLATFORM_API, kind },
      mode: "Pipeline",
      pipeline: [
        { step: "patch-and-transform", functionRef: { name: "crossplane-contrib-function-patch-and-transform" }, input: { apiVersion: "pt.fn.crossplane.io/v1beta1", kind: "Resources", ...input } },
        { step: "automatically-detect-ready-composed-resources", functionRef: { name: "crossplane-contrib-function-auto-ready" } },
        // Crossplane's Ready only says the resources exist; this says when the cloud refuses a change to one.
        {
          step: "report-composed-resource-errors",
          functionRef: { name: "crossplane-contrib-function-status-transformer" },
          input: {
            apiVersion: "function-status-transformer.fn.crossplane.io/v1beta1",
            kind: "StatusTransformation",
            statusConditionHooks: [
              {
                matchers: [
                  {
                    type: "AnyResourceMatchesAnyCondition",
                    resources: [{ name: ".*" }],
                    conditions: [{ type: "Synced", status: "False", reason: "ReconcileError", message: "(?P<Error>(create|update|delete|observe) failed: .+)" }],
                  },
                ],
                setConditions: [{ target: "Composite", condition: { type: "ResourcesSynced", status: "False", reason: "ComposedResourceError", message: "A composed resource can't be reconciled: {{ .Error }}" } }],
              },
              {
                matchers: [{ type: "AllResourcesMatchAllConditions", resources: [{ name: ".*" }], conditions: [{ type: "Synced", status: "True" }] }],
                setConditions: [{ target: "Composite", condition: { type: "ResourcesSynced", status: "True", reason: "AllComposedResourcesSynced" } }],
              },
            ],
          },
        },
      ],
    },
  }
}

function platformCompositions(): K8sObject[] {
  const team = (toFieldPath: string) => from("metadata.namespace", toFieldPath, trimPrefix("infra-"))
  return [
    composition("bucket-gcp", "Bucket", "gcp", "A Cloud Storage bucket: uniform access, never public.", {
      resources: [
        {
          name: "bucket",
          base: gcp("storage", "Bucket", { storageClass: "STANDARD", uniformBucketLevelAccess: true, publicAccessPrevention: "enforced", forceDestroy: false, labels: { "managed-by": "crossplane" } }),
          patches: [
            from("metadata.name", EXT, fmt("acme-%s")),
            from("spec.environment", "spec.providerConfigRef.name", map(GCP_PROJECTS)),
            from("spec.location", "spec.forProvider.location", map({ eu: "EU", us: "US" })),
            from("spec.versioning", "spec.forProvider.versioning.enabled"),
            from("spec.encryptionKey", "spec.forProvider.encryption.defaultKmsKeyName"),
            team("spec.forProvider.labels.team"),
            to("status.atProvider.url", "status.url"),
          ],
        },
      ],
    }),
    composition("bucket-aws", "Bucket", "aws", "An S3 bucket with versioning, KMS encryption and every public access blocked.", {
      patchSets: [
        {
          name: "aws",
          patches: [from("spec.environment", "spec.providerConfigRef.name", map(AWS_CONFIGS)), from("spec.location", "spec.forProvider.region", map({ eu: "eu-west-1", us: "us-east-1" }))],
        },
      ],
      resources: [
        {
          name: "bucket",
          base: aws("s3", "Bucket", { forceDestroy: false, tags: { "managed-by": "crossplane" } }),
          patches: [patchSet("aws"), from("metadata.name", EXT, fmt("acme-%s")), team("spec.forProvider.tags.team"), to("status.atProvider.arn", "status.arn"), to("status.atProvider.id", "status.url", fmt("s3://%s"))],
        },
        {
          name: "versioning",
          base: aws("s3", "BucketVersioning", { bucketSelector: controlled, versioningConfiguration: { status: "Enabled" } }),
          patches: [patchSet("aws"), from("spec.versioning", "spec.forProvider.versioningConfiguration.status", asString, map({ true: "Enabled", false: "Suspended" }))],
        },
        {
          name: "public-access-block",
          base: aws("s3", "BucketPublicAccessBlock", { bucketSelector: controlled, blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true }),
          patches: [patchSet("aws")],
        },
        {
          name: "encryption",
          base: aws("s3", "BucketServerSideEncryptionConfiguration", { bucketSelector: controlled, rule: [{ applyServerSideEncryptionByDefault: { sseAlgorithm: "aws:kms" }, bucketKeyEnabled: true }] }),
          patches: [patchSet("aws"), from("spec.encryptionKey", "spec.forProvider.rule[0].applyServerSideEncryptionByDefault.kmsMasterKeyId")],
        },
      ],
    }),
    composition("kubernetescluster-gke", "KubernetesCluster", "gcp", "A regional GKE cluster on the platform VPC with Workload Identity, and one autoscaled node pool.", {
      patchSets: [{ name: "gcp", patches: [from("spec.environment", "spec.providerConfigRef.name", map(GCP_PROJECTS)), from("spec.region", "spec.forProvider.location")] }],
      resources: [
        {
          name: "cluster",
          base: gcp("container", "Cluster", {
            initialNodeCount: 1,
            removeDefaultNodePool: true,
            deletionProtection: true,
            network: "platform",
            networkingMode: "VPC_NATIVE",
            ipAllocationPolicy: { clusterSecondaryRangeName: "pods", servicesSecondaryRangeName: "services" },
            releaseChannel: { channel: "REGULAR" },
          }),
          patches: [
            patchSet("gcp"),
            from("metadata.name", EXT),
            from("spec.version", "spec.forProvider.minMasterVersion"),
            from("spec.region", "spec.forProvider.subnetwork", fmt("platform-%s")),
            from("spec.environment", "spec.forProvider.workloadIdentityConfig.workloadPool", map(GCP_PROJECTS), fmt("%s.svc.id.goog")),
            to("status.atProvider.endpoint", "status.endpoint", fmt("https://%s")),
            to("status.atProvider.masterVersion", "status.version"),
          ],
        },
        {
          name: "nodepool",
          base: gcp("container", "NodePool", {
            clusterSelector: controlled,
            management: { autoRepair: true, autoUpgrade: true },
            nodeConfig: { diskSizeGb: 100, oauthScopes: ["https://www.googleapis.com/auth/cloud-platform"], workloadMetadataConfig: { mode: "GKE_METADATA" } },
          }),
          patches: [
            patchSet("gcp"),
            from("spec.nodes.pool", EXT),
            from("spec.nodes.count", "spec.forProvider.nodeCount"),
            from("spec.nodes.instanceType", "spec.forProvider.nodeConfig.machineType"),
            to("status.atProvider.nodeCount", "status.nodes"),
          ],
        },
      ],
    }),
    composition("kubernetescluster-eks", "KubernetesCluster", "aws", "An EKS cluster with API access entries, its IAM roles, and one managed node group.", {
      patchSets: [
        { name: "aws", patches: [from("spec.environment", "spec.providerConfigRef.name", map(AWS_CONFIGS))] },
        { name: "region", patches: [from("spec.region", "spec.forProvider.region")] },
      ],
      resources: [
        { name: "controlplane-role", base: aws("iam", "Role", { assumeRolePolicy: assumeRole("eks.amazonaws.com") }, { role: "controlplane" }), patches: [patchSet("aws"), from("metadata.name", EXT, fmt("%s-controlplane"))] },
        {
          name: "controlplane-policy",
          base: aws("iam", "RolePolicyAttachment", { policyArn: "arn:aws:iam::aws:policy/AmazonEKSClusterPolicy", roleSelector: { ...controlled, matchLabels: { role: "controlplane" } } }),
          patches: [patchSet("aws")],
        },
        {
          name: "cluster",
          base: aws("eks", "Cluster", { roleArnSelector: { ...controlled, matchLabels: { role: "controlplane" } }, accessConfig: { authenticationMode: "API" }, vpcConfig: { endpointPrivateAccess: true, endpointPublicAccess: true } }),
          patches: [patchSet("aws"), patchSet("region"), from("metadata.name", EXT), from("spec.version", "spec.forProvider.version"), to("status.atProvider.endpoint", "status.endpoint"), to("status.atProvider.version", "status.version")],
        },
        { name: "node-role", base: aws("iam", "Role", { assumeRolePolicy: assumeRole("ec2.amazonaws.com") }, { role: "node" }), patches: [patchSet("aws"), from("metadata.name", EXT, fmt("%s-nodes"))] },
        {
          name: "node-policy",
          base: aws("iam", "RolePolicyAttachment", { policyArn: "arn:aws:iam::aws:policy/AmazonEKSWorkerNodePolicy", roleSelector: { ...controlled, matchLabels: { role: "node" } } }),
          patches: [patchSet("aws")],
        },
        {
          name: "nodegroup",
          base: aws("eks", "NodeGroup", {
            clusterNameSelector: controlled,
            nodeRoleArnSelector: { ...controlled, matchLabels: { role: "node" } },
            amiType: "AL2023_x86_64_STANDARD",
            capacityType: "ON_DEMAND",
            scalingConfig: { minSize: 1, maxSize: 12 },
            updateConfig: { maxUnavailable: 1 },
          }),
          patches: [
            patchSet("aws"),
            patchSet("region"),
            from("spec.nodes.pool", EXT),
            from("spec.nodes.count", "spec.forProvider.scalingConfig.desiredSize"),
            from("spec.nodes.instanceType", "spec.forProvider.instanceTypes[0]"),
            to("status.atProvider.scalingConfig.desiredSize", "status.nodes"),
          ],
        },
      ],
    }),
  ]
}

// ---------------------------------------------------------------- the seed

interface XrSeed {
  kind: "KubernetesCluster" | "Bucket"
  namespace: string
  name: string
  provider: "gcp" | "aws"
  spec: Record<string, unknown>
  ageMs: number
  team: string
  /** Composed resources the cloud is still creating. */
  inProgress?: string[]
  /** Adjusts what was seeded: what the cloud reports, or a failed update. */
  tweak?: (byName: Map<string, K8sObject>, xr: K8sObject) => void
}

export function crossplaneObjects(c: ClusterSeed, ctx: BuildCtx, fleet: ClusterSeed[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === CROSSPLANE_NS)) return []
  const r = ctx.r
  const out: K8sObject[] = []
  const age = 360 * DAY

  // Packages: the providers the platform installed (their families came in as dependencies) and the functions.
  PACKAGES.forEach((p, i) => {
    const at = ago(age - (i + 1) * MIN)
    out.push({
      apiVersion: "pkg.crossplane.io/v1",
      kind: p.kind,
      metadata: meta(ctx, p.name, undefined, age - i * MIN),
      spec: { package: p.pkg, packagePullPolicy: "IfNotPresent", revisionActivationPolicy: "Automatic", revisionHistoryLimit: 1, skipDependencyResolution: false },
      status: {
        currentIdentifier: p.pkg,
        currentRevision: revisionOf(p),
        resolvedPackage: p.pkg,
        conditions: [cond("Installed", true, "ActivePackageRevision", ago(r.int(3, 40) * DAY)), cond("Healthy", true, "HealthyPackageRevision", at)],
      },
    })
  })

  const configs: K8sObject[] = [
    ...Object.values(GCP_PROJECTS).map<K8sObject>((project) => ({
      apiVersion: "gcp.m.upbound.io/v1beta1",
      kind: "ClusterProviderConfig",
      metadata: meta(ctx, project, undefined, age),
      spec: { projectID: project, credentials: { source: "InjectedIdentity" } },
      status: { users: 0 },
    })),
    ...Object.values(AWS_CONFIGS).map<K8sObject>((name) => ({
      apiVersion: "aws.m.upbound.io/v1beta1",
      kind: "ClusterProviderConfig",
      metadata: meta(ctx, name, undefined, age),
      spec: { credentials: { source: "WebIdentity", webIdentity: { roleARN: `arn:aws:iam::${AWS_ACCOUNTS[name]}:role/crossplane-${c.name}` } } },
      status: { users: 0 },
    })),
  ]
  out.push(...configs)

  const xrds = platformXrds().map((x) => {
    x.metadata = meta(ctx, x.metadata.name, undefined, age - HOUR)
    x.status = xrdStatus(x, ago(age - HOUR))
    return x
  })
  const compositions = platformCompositions().map((x) => {
    x.metadata = { ...meta(ctx, x.metadata.name, undefined, r.int(20, 90) * DAY), labels: x.metadata.labels, annotations: x.metadata.annotations }
    return x
  })
  out.push(...xrds, ...xrds.map(xrdCrd), ...compositions)

  // ---------------------------------------------------------------- composite resources

  const seeds: XrSeed[] = []
  const minor = (v: string) => v.replace(/^v/, "").split(".").slice(0, 2).join(".")
  for (const name of ["prod-eu-west-1", "prod-us-east-1", "staging-eu-west-1"]) {
    const f = fleet.find((x) => x.name === name)
    if (!f) continue
    const eks = f.spec.provider === "eks"
    const pool = f.pools[0]
    const resized = name === "prod-us-east-1"
    seeds.push({
      kind: "KubernetesCluster",
      namespace: "infra-platform",
      name,
      provider: eks ? "aws" : "gcp",
      team: "platform",
      ageMs: Math.min(f.ageDays * DAY, age - DAY),
      // The platform asked for a sixth node to replace the NotReady one; EKS won't resize a degraded node group.
      spec: { environment: f.spec.environment, region: f.spec.region, version: minor(f.version), nodes: { pool: pool.name, instanceType: pool.instanceType, count: pool.count + (resized ? 1 : 0) } },
      tweak: (byName, xr) => {
        // What the cloud reports is what the fleet runs.
        const cluster = byName.get("cluster")!
        const version = f.version.replace(/^v/, "")
        if (eks) {
          cluster.status.atProvider = { ...cluster.status.atProvider, endpoint: f.spec.server, version: minor(f.version) }
        } else {
          cluster.status.atProvider = { ...cluster.status.atProvider, endpoint: f.spec.server.replace(/^https:\/\//, ""), masterVersion: version }
          byName.get("nodepool")!.status.atProvider.version = version
        }
        if (!resized) return
        xr.metadata.generation = 2
        const ng = byName.get("nodegroup")!
        const since = ago(40 * MIN)
        const message = `update failed: async update failed: failed to update the resource: [{0 updating EKS Node Group (${name}:${pool.name}): operation error EKS: UpdateNodegroupConfig, https response error StatusCode: 409, RequestID: ${hex(r, 8)}-${hex(r, 4)}-${hex(r, 4)}-${hex(r, 4)}-${hex(r, 12)}, ResourceInUseException: Nodegroup cannot be updated as it is currently not in Active State  []}]`
        ng.metadata.generation = 2
        ng.status.atProvider = { ...ng.status.atProvider, status: "DEGRADED", scalingConfig: { ...ng.status.atProvider.scalingConfig, desiredSize: pool.count } }
        ng.status.conditions = [syncError(message, since), ng.status.conditions.find((x: Condition) => x.type === "Ready"), ...asyncFailed(message, since)]
        out.push(makeEvent(ctx, ng, "Warning", "CannotUpdateExternalResource", message, { count: 9, ageMs: 3 * MIN, firstAgeMs: 40 * MIN, source: eventSource(ng) }))
      },
    })
  }
  seeds.push({
    kind: "KubernetesCluster",
    namespace: "infra-platform",
    name: "sandbox-eu-west-1",
    provider: "gcp",
    team: "platform",
    ageMs: 7 * MIN,
    spec: { environment: "development", region: "europe-west1", version: "1.34", nodes: { pool: "default-pool", instanceType: "e2-standard-4", count: 2 } },
    inProgress: ["cluster"],
  })

  const bucket = (namespace: string, name: string, provider: "gcp" | "aws", spec: Record<string, unknown>, ageMs: number): XrSeed => ({
    kind: "Bucket",
    namespace,
    name,
    provider,
    spec: { versioning: true, ...spec },
    ageMs,
    team: namespace === "infra-platform" ? "platform" : `team-${namespace.replace(/^infra-/, "")}`,
  })
  seeds.push(
    bucket("infra-storefront", "storefront-assets", "gcp", { environment: "production", location: "eu" }, 210 * DAY),
    // The name was taken years ago by a bucket made by hand in the old AWS account.
    bucket("infra-storefront", "storefront-media-us", "aws", { environment: "production", location: "us" }, 2 * DAY + 3 * HOUR),
    bucket("infra-payments", "payments-statements", "aws", { environment: "production", location: "us" }, 150 * DAY),
    // The key lives in the payments KMS project, where acme-prod's storage service agent has no role yet.
    bucket("infra-payments", "payments-ledger-exports", "gcp", { environment: "production", location: "eu", encryptionKey: "projects/acme-payments-kms/locations/europe/keyRings/payments/cryptoKeys/ledger-exports" }, 3 * HOUR + 10 * MIN),
    bucket("infra-search", "search-snapshots-prod", "gcp", { environment: "production", location: "eu", versioning: false }, 180 * DAY),
    bucket("infra-search", "search-snapshots-staging", "gcp", { environment: "staging", location: "eu", versioning: false }, 120 * DAY),
    bucket("infra-platform", "platform-velero-backups", "gcp", { environment: "production", location: "eu" }, 300 * DAY),
  )

  const composed: K8sObject[] = []
  for (const s of seeds) {
    const xrd = xrds.find((x) => x.spec.names.kind === s.kind)!
    const xr: K8sObject = {
      apiVersion: PLATFORM_API,
      kind: s.kind,
      metadata: meta(ctx, s.name, s.namespace, s.ageMs, { labels: { team: s.team } }),
      spec: { ...s.spec, crossplane: { compositionSelector: { matchLabels: { provider: s.provider } }, compositionUpdatePolicy: "Automatic" } },
    }
    const comp = selectComposition(xr, compositions, xrd)!
    xr.spec.crossplane.compositionRef = { name: comp.metadata.name }
    const mrs = compose(xr, comp, [], r)
    for (const mr of mrs) mr.metadata = { ...meta(ctx, mr.metadata.name, s.namespace, s.ageMs - 2000), ...mr.metadata }

    // Create them the way Crossplane does: whatever can resolve its references goes first.
    const readyAt = ago(Math.max(MIN, s.ageMs - (s.kind === "KubernetesCluster" ? 12 : 1) * MIN))
    const failedAt = ago(s.ageMs - MIN)
    const settled = new Set<K8sObject>()
    for (let pass = 0; pass < mrs.length; pass++) {
      for (const mr of mrs) {
        if (settled.has(mr)) continue
        const name = mr.metadata.annotations![RESOURCE_NAME]
        if (s.inProgress?.includes(name)) {
          mr.status = { conditions: [synced(failedAt), creating(failedAt), ...asyncOngoing(failedAt)] }
          settled.add(mr)
          continue
        }
        if (resolveReferences(mr, mrs)) continue
        const failure = createFailure(mr, r)
        if (failure) {
          mr.status = { conditions: [syncError(failure, failedAt), creating(failedAt), ...asyncFailed(failure, failedAt)] }
          out.push(makeEvent(ctx, mr, "Warning", "CannotCreateExternalResource", failure, { count: Math.max(2, Math.floor(s.ageMs / (10 * MIN))), ageMs: r.int(1, 9) * MIN, firstAgeMs: s.ageMs - MIN, source: eventSource(mr) }))
        } else {
          mr.status = { atProvider: observe(mr, r), conditions: [synced(readyAt), available(readyAt), ...asyncDone(readyAt)] }
        }
        settled.add(mr)
      }
    }
    for (const mr of mrs.filter((m) => !settled.has(m))) {
      const reason = `cannot resolve references: ${resolveReferences(mr, mrs)}`
      mr.status = { conditions: [syncError(reason, failedAt)] }
      out.push(makeEvent(ctx, mr, "Warning", "CannotResolveResourceReferences", reason, { count: Math.max(2, Math.floor(s.ageMs / (30 * 1000))), ageMs: 20 * 1000, firstAgeMs: s.ageMs - 1000, source: eventSource(mr) }))
    }
    s.tweak?.(new Map(mrs.map((m) => [m.metadata.annotations![RESOURCE_NAME], m])), xr)

    xr.spec.crossplane.resourceRefs = mrs.map(resourceRef)
    xr.status = compositeStatus(xr, comp, mrs, readyAt)
    out.push(xr, ...mrs)
    composed.push(...mrs)
  }

  for (const pc of configs) {
    const family = groupOf(pc).split(".")[0]
    pc.status.users = composed.filter((m) => groupOf(m).endsWith(`.${family}.m.upbound.io`) && m.spec.providerConfigRef?.name === pc.metadata.name).length
  }
  return out
}
