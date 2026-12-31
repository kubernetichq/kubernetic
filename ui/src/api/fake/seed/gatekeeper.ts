// OPA Gatekeeper on the edge cluster, the only policy engine there, and on
// staging, where the platform team tries it beside Kyverno and so only warns
// and reports. Three policies from its library, an owner label, approved
// registries and no floating tags, and on staging one of the team's own that
// doesn't compile.
//
// Violations aren't made up: each constraint is audited by the small engine
// below against what the cluster runs, which the fake server also runs at
// admission and again after a change.

import type { K8sObject } from "../../types"
import { meta, ownerRef, type BuildCtx } from "../objects"
import { DAY, rng } from "../rand"
import { crd } from "./crds"
import type { ClusterSeed } from "./fleet"

export const GATEKEEPER_NS = "gatekeeper-system"
const TEMPLATES = "templates.gatekeeper.sh"
const CONSTRAINTS = "constraints.gatekeeper.sh"
/** Its audit runs once a minute, and lists this many violations of each constraint. */
export const AUDIT_MS = 60_000
const LISTED = 20

export const isConstraintTemplate = (o: K8sObject) => o.kind === "ConstraintTemplate" && o.apiVersion.startsWith(`${TEMPLATES}/`)
export const isConstraint = (o: K8sObject) => o.apiVersion.startsWith(`${CONSTRAINTS}/`)
export const hasGatekeeper = (c: ClusterSeed) => c.namespaces.some((n) => n.name === GATEKEEPER_NS)

// ---------------------------------------------------------------- the engine

const images = (o: K8sObject): { name: string; image: string }[] => (o.kind === "Pod" ? o.spec?.containers : o.spec?.template?.spec?.containers) ?? []

/** What an object breaks of a policy, by its kind; one the fake doesn't know (its Rego isn't run) finds nothing. */
const POLICIES: Record<string, (o: K8sObject, parameters: any) => string[]> = { // eslint-disable-line @typescript-eslint/no-explicit-any
  K8sRequiredLabels: (o, p) => {
    const missing = ((p?.labels ?? []) as { key: string }[]).map((l) => l.key).filter((k) => !o.metadata.labels?.[k])
    return missing.length ? [`you must provide labels: {${missing.map((k) => `"${k}"`).join(", ")}}`] : []
  },
  K8sDisallowedTags: (o, p) =>
    images(o)
      .filter((c) => ((p?.tags ?? []) as string[]).some((t) => c.image.endsWith(`:${t}`)))
      .map((c) => `container <${c.name}> uses a disallowed tag <${c.image}>; disallowed tags are ${JSON.stringify(p.tags)}`),
  K8sAllowedRepos: (o, p) =>
    images(o)
      .filter((c) => !((p?.repos ?? []) as string[]).some((r) => c.image.startsWith(r)))
      .map((c) => `container <${c.name}> has an invalid image repo <${c.image}>, allowed repos are ${JSON.stringify(p?.repos ?? [])}`),
}

const matchesName = (pattern: string, name: string) =>
  pattern.startsWith("*") ? name.endsWith(pattern.slice(1)) : pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern

function applies(constraint: K8sObject, o: K8sObject): boolean {
  const m = constraint.spec?.match ?? {}
  const group = o.apiVersion.includes("/") ? o.apiVersion.split("/")[0] : ""
  const takes = (list: string[] | undefined, v: string) => !list?.length || list.includes("*") || list.includes(v)
  // A Namespace is in the namespace it is.
  const ns = o.kind === "Namespace" ? o.metadata.name : o.metadata.namespace
  return (
    (!m.kinds?.length || m.kinds.some((k: { apiGroups?: string[]; kinds?: string[] }) => takes(k.apiGroups, group) && takes(k.kinds, o.kind))) &&
    (!m.namespaces?.length || (!!ns && m.namespaces.some((n: string) => matchesName(n, ns)))) &&
    !(ns && m.excludedNamespaces?.some((n: string) => matchesName(n, ns)))
  )
}

const breaks = (constraint: K8sObject, o: K8sObject) => (applies(constraint, o) ? (POLICIES[constraint.kind]?.(o, constraint.spec?.parameters) ?? []) : [])

const actionOf = (constraint: K8sObject): string => constraint.spec?.enforcementAction ?? "deny"

/** Why its webhook turns an object away, as it says it, if any constraint in `deny` does. */
export function gatekeeperDenial(o: K8sObject, constraints: K8sObject[]): string | undefined {
  const why = constraints.filter((c) => actionOf(c) === "deny").flatMap((c) => breaks(c, o).map((m) => `[${c.metadata.name}] ${m}`))
  return why.length ? `admission webhook "validation.gatekeeper.sh" denied the request: ${why.join("\n")}` : undefined
}

/** Its pods, as a template or a constraint says which took it. */
const byPod = (pods: string[], more: Record<string, unknown>) =>
  [...pods].sort().map((id) => ({ id, observedGeneration: 1, operations: id.includes("-audit-") ? ["audit", "generate", "mutation-status", "status"] : ["mutation-webhook", "webhook"], ...more }))

/** What an audit writes on a constraint. */
export function auditStatus(constraint: K8sObject, objs: K8sObject[], pods: string[], at: string) {
  const violations = objs.flatMap((o) =>
    breaks(constraint, o).map((message) => {
      const [group, version] = o.apiVersion.includes("/") ? o.apiVersion.split("/") : ["", o.apiVersion]
      return { enforcementAction: actionOf(constraint), group, version, kind: o.kind, name: o.metadata.name, ...(o.metadata.namespace ? { namespace: o.metadata.namespace } : {}), message }
    }),
  )
  return {
    auditTimestamp: at,
    byPod: byPod(pods, { constraintUID: constraint.metadata.uid, enforced: true }),
    totalViolations: violations.length,
    ...(violations.length ? { violations: violations.slice(0, LISTED) } : {}),
  }
}

/** The one mistake the fake's compiler finds: a builtin of an OPA older than Gatekeeper's, as staging's template calls. */
const compileError = (template: K8sObject): string | undefined => {
  const call = /\b(re_match|any|all)\(/.exec(template.spec?.targets?.[0]?.rego ?? "")
  return call ? `invalid ConstraintTemplate: invalid import: 1 error occurred: ${template.metadata.name}:4: rego_type_error: undefined function ${call[1]}` : undefined
}

export function templateStatus(template: K8sObject, pods: string[]) {
  const message = compileError(template)
  return { byPod: byPod(pods, message ? { errors: [{ code: "ingest_error", message }] } : {}), created: !message }
}

/** The CRD Gatekeeper makes of a template that compiled: its constraint kind. */
export function constraintCrd(template: K8sObject, identity: K8sObject["metadata"]): K8sObject {
  const kind: string = template.spec.crd.spec.names.kind
  const made = crd(CONSTRAINTS, "v1beta1", kind, kind.toLowerCase(), "Cluster", {
    categories: ["constraint", "constraints"],
    columns: [
      { name: "enforcement-action", type: "string", jsonPath: ".spec.enforcementAction" },
      { name: "total-violations", type: "integer", jsonPath: ".status.totalViolations" },
    ],
  })
  return { ...made, metadata: { ...identity, name: made.metadata.name, labels: { "gatekeeper.sh/constraint": "yes" }, ownerReferences: [ownerRef(template)] } }
}

/** A line of its audit's log: what it found of a constraint. */
export function gatekeeperLogLine(objects: K8sObject[], r: ReturnType<typeof rng>, at: string): string {
  const ts = Date.parse(at) / 1000
  const mine = objects.filter(isConstraint)
  if (!mine.length) return JSON.stringify({ level: "info", ts, logger: "controller", msg: "Auditing via discovery client", process: "audit" })
  const c = r.pick(mine)
  const about = { process: "audit", audit_id: at, constraint_group: CONSTRAINTS, constraint_api_version: "v1beta1", constraint_kind: c.kind, constraint_name: c.metadata.name, constraint_namespace: "", constraint_action: actionOf(c) }
  const v = c.status?.violations?.length && r.next() < 0.6 ? r.pick(c.status.violations as Record<string, string>[]) : undefined
  return JSON.stringify(
    v
      ? { level: "info", ts, logger: "controller", msg: v.message, ...about, event_type: "violation_audited", resource_group: v.group, resource_api_version: v.version, resource_kind: v.kind, resource_namespace: v.namespace ?? "", resource_name: v.name }
      : { level: "info", ts, logger: "controller", msg: "audit results for constraint", ...about, event_type: "constraint_audited", constraint_status: "enforced", constraint_violations: String(c.status?.totalViolations ?? 0) },
  )
}

// ---------------------------------------------------------------- what runs where

const LABELS_REGO = `package k8srequiredlabels

violation[{"msg": msg, "details": {"missing_labels": missing}}] {
  provided := {label | input.review.object.metadata.labels[label]}
  required := {label | label := input.parameters.labels[_].key}
  missing := required - provided
  count(missing) > 0
  msg := sprintf("you must provide labels: %v", [missing])
}
`
const TAGS_REGO = `package k8sdisallowedtags

violation[{"msg": msg}] {
  container := input.review.object.spec.containers[_]
  tag := input.parameters.tags[_]
  endswith(container.image, sprintf(":%v", [tag]))
  msg := sprintf("container <%v> uses a disallowed tag <%v>; disallowed tags are %v", [container.name, container.image, input.parameters.tags])
}
`
const REPOS_REGO = `package k8sallowedrepos

violation[{"msg": msg}] {
  container := input.review.object.spec.containers[_]
  not strings.any_prefix_match(container.image, input.parameters.repos)
  msg := sprintf("container <%v> has an invalid image repo <%v>, allowed repos are %v", [container.name, container.image, input.parameters.repos])
}
`
const DIGEST_REGO = `package k8simagedigests

violation[{"msg": msg}] {
  container := input.review.object.spec.containers[_]
  not re_match("@sha256:[a-f0-9]{64}$", container.image)
  msg := sprintf("container <%v> uses an image without a digest <%v>", [container.name, container.image])
}
`

export function gatekeeperObjects(c: ClusterSeed, shared: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!hasGatekeeper(c)) return []
  // Its own random stream, so nothing seeded after it changes.
  const ctx = { ...shared, r: rng(`${c.name}/gatekeeper`) }
  const age = Math.min(40, c.ageDays - 3) * DAY
  const pods = gatekeeperPods(objs)
  const edge = c.spec.environment === "production"

  const template = (kind: string, title: string, description: string, rego: string, schema: Record<string, unknown>): K8sObject => {
    const t: K8sObject = {
      apiVersion: `${TEMPLATES}/v1`,
      kind: "ConstraintTemplate",
      metadata: meta(ctx, kind.toLowerCase(), undefined, age, { annotations: { "metadata.gatekeeper.sh/title": title, "metadata.gatekeeper.sh/version": "1.1.2", description } }),
      spec: {
        crd: { spec: { names: { kind }, validation: { openAPIV3Schema: { type: "object", properties: schema } } } },
        targets: [{ target: "admission.k8s.gatekeeper.sh", rego }],
      },
    }
    t.status = templateStatus(t, pods)
    return t
  }
  const strings = { type: "array", items: { type: "string" } }
  const templates = [
    template("K8sRequiredLabels", "Required Labels", "Requires resources to contain specified labels, with values matching provided regular expressions.", LABELS_REGO, {
      labels: { type: "array", items: { type: "object", properties: { key: { type: "string" }, allowedRegex: { type: "string" } } } },
    }),
    template("K8sDisallowedTags", "Disallow tags", "Requires container images to have an image tag different from the ones in the specified list.", TAGS_REGO, { tags: strings }),
    template("K8sAllowedRepos", "Allowed Repositories", "Requires container images to begin with a string from the specified list.", REPOS_REGO, { repos: strings }),
    ...(edge ? [] : [template("K8sImageDigests", "Image Digests", "Requires container images to contain a digest.", DIGEST_REGO, {})]),
  ]

  const constraint = (kind: string, name: string, enforcementAction: string, match: Record<string, unknown>, parameters: Record<string, unknown>): K8sObject => {
    const o: K8sObject = {
      apiVersion: `${CONSTRAINTS}/v1beta1`,
      kind,
      metadata: meta(ctx, name, undefined, age - DAY),
      spec: { enforcementAction, match, parameters },
    }
    o.status = auditStatus(o, objs, pods, new Date(Date.now() - 25_000).toISOString())
    return o
  }
  const onPods = [{ apiGroups: [""], kinds: ["Pod"] }]
  const system = ["kube-system", "flux-system", GATEKEEPER_NS]
  const constraints = [
    constraint("K8sRequiredLabels", "namespaces-have-a-team", edge ? "deny" : "warn", { kinds: [{ apiGroups: [""], kinds: ["Namespace"] }], excludedNamespaces: ["kube-*", "default"] }, { labels: [{ key: "team" }] }),
    constraint("K8sRequiredLabels", "workloads-have-an-owner", "dryrun", { kinds: [{ apiGroups: ["apps"], kinds: ["Deployment", "StatefulSet"] }], excludedNamespaces: system }, { labels: [{ key: "owner" }] }),
    constraint("K8sDisallowedTags", "no-latest", edge ? "deny" : "warn", { kinds: onPods, excludedNamespaces: ["kube-system"] }, { tags: ["latest"] }),
    constraint("K8sAllowedRepos", "approved-registries", edge ? "warn" : "dryrun", { kinds: onPods, excludedNamespaces: system }, { repos: ["ghcr.io/", "quay.io/", "registry.k8s.io/"] }),
  ]
  const crds = templates.filter((t) => t.status!.created).map((t) => constraintCrd(t, meta(ctx, t.metadata.name, undefined, age)))
  return [...templates, ...crds, ...constraints]
}

export const gatekeeperPods = (objs: K8sObject[]) => objs.filter((o) => o.kind === "Pod" && o.metadata.namespace === GATEKEEPER_NS).map((o) => o.metadata.name)
