// Kyverno on every cluster but dev: the platform's ClusterPolicies (Pod
// Security baseline, pinned image tags, approved registries, probes, an owner
// label on every namespace, and a mutation), exceptions for the two workloads
// that need them, and on clusters that run payments, the team's own Policy that
// verifies its images were signed by its release workflow on main.
//
// Reports aren't made up: each pod controller and namespace is evaluated
// against the policies by the small engine below, which the fake server also
// runs at admission (denying what an Enforce rule fails) and in background
// scans. What it finds follows from the seed: Grafana and Redis still come from
// Docker Hub (restrict-image-registries is in Audit while they move to the
// mirror), the workers that listen on no port have no probes (reported as
// warnings: that policy isn't scored), and staging runs payments 3.9.0-rc.1,
// signed by the release branch's workflow rather than main's. On prod-us
// someone keeps trying to deploy a `:latest` debug build of the storefront, and
// on prod-eu an unsigned payments hotfix was turned away.

import type { K8sObject } from "../../types"
import { makeEvent, meta, ownerRef, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN } from "../rand"
import { type ClusterSeed } from "./fleet"

export const KYVERNO_NS = "kyverno"
const API = "kyverno.io/v1"
const EXCEPTION_API = "kyverno.io/v2"
const REPORT_API = "wgpolicyk8s.io/v1alpha2"

/** Kyverno's default resource filters leave these namespaces alone. */
const FILTERED_NAMESPACES = ["kube-system", KYVERNO_NS]
/** Kinds Kyverno generates `autogen-` rules for from a rule on Pods. */
const POD_CONTROLLERS = ["DaemonSet", "Deployment", "Job", "ReplicaSet", "ReplicationController", "StatefulSet"]
/** Kinds the fake evaluates and reports on. Kyverno also reports Pods; their results repeat their controller's. */
export const EVALUATED_KINDS = ["Deployment", "StatefulSet", "DaemonSet", "Namespace"]

const SIGNING_ISSUER = "https://token.actions.githubusercontent.com"
const RELEASE_WORKFLOW = "https://github.com/acme/payments/.github/workflows/release.yaml"

// ---------------------------------------------------------------- the engine

type Rule = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export interface Finding {
  policy: K8sObject
  rule: string
  result: "pass" | "fail" | "warn" | "skip"
  message: string
  /** A failing Enforce rule: admission denies the request. */
  blocks: boolean
  exception?: string
}

const isKyverno = (o: K8sObject) => o.apiVersion.startsWith("kyverno.io/")
export const isKyvernoPolicy = (o: K8sObject) => isKyverno(o) && (o.kind === "ClusterPolicy" || o.kind === "Policy")
const policyName = (p: K8sObject) => (p.kind === "Policy" ? `${p.metadata.namespace}/${p.metadata.name}` : p.metadata.name)

function glob(pattern: string, value: string): boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`)
  return re.test(value)
}

/** One value against a Kyverno pattern leaf: `a | b`, `!x`, `>0`, `?*` and wildcards. */
function matchScalar(value: unknown, pattern: unknown): boolean {
  if (typeof pattern !== "string") return String(value) === String(pattern)
  return pattern.split("|").some((alt) => {
    const p = alt.trim()
    if (p.startsWith("!")) return value === undefined || !matchScalar(value, p.slice(1))
    const cmp = p.match(/^(>=|<=|>|<)(-?\d+(\.\d+)?)$/)
    if (cmp) {
      const n = Number(value)
      const t = Number(cmp[2])
      return !Number.isNaN(n) && { ">": n > t, "<": n < t, ">=": n >= t, "<=": n <= t }[cmp[1]]!
    }
    return value !== undefined && value !== null && glob(p, String(value))
  })
}

/**
 * Matches `value` against a validate pattern and returns the path where it
 * fails, or undefined. Supports the equality anchor `=(key)` (checked only
 * when present) and `X(key)` (must be absent); a list pattern's first element
 * applies to every item.
 */
function mismatch(value: unknown, pattern: unknown, path: string): string | undefined {
  if (Array.isArray(pattern)) {
    if (!Array.isArray(value)) return path
    for (let i = 0; i < value.length; i++) {
      const m = mismatch(value[i], pattern[0], `${path}${i}/`)
      if (m) return m
    }
    return undefined
  }
  if (pattern && typeof pattern === "object") {
    if (!value || typeof value !== "object") return path
    for (const [k, p] of Object.entries(pattern)) {
      const anchor = k.match(/^([=X])\((.+)\)$/)
      const key = anchor ? anchor[2] : k
      const v = (value as Record<string, unknown>)[key]
      if (anchor?.[1] === "X") {
        if (v !== undefined) return `${path}${key}/`
        continue
      }
      if (anchor?.[1] === "=" && v === undefined) continue
      const m = mismatch(v, p, `${path}${key}/`)
      if (m) return m
    }
    return undefined
  }
  return matchScalar(value, pattern) ? undefined : path
}

interface Match {
  kinds?: string[]
  namespaces?: string[]
  names?: string[]
}

function matchesResources(obj: K8sObject, m: Match, kinds: string[]): boolean {
  return (
    kinds.includes(obj.kind) &&
    (!m.namespaces?.length || m.namespaces.some((n) => glob(n, obj.metadata.namespace ?? ""))) &&
    (!m.names?.length || m.names.some((n) => glob(n, obj.metadata.name)))
  )
}

/** The kinds a rule applies to directly, and whether `obj` is reached through an autogen rule. */
function ruleTarget(rule: Rule, obj: K8sObject): { autogen: boolean } | undefined {
  const blocks: Match[] = (rule.match?.any ?? rule.match?.all ?? []).map((b: { resources?: Match }) => b.resources ?? {})
  for (const m of blocks) {
    if (matchesResources(obj, m, m.kinds ?? [])) return { autogen: false }
    if (m.kinds?.includes("Pod") && matchesResources(obj, m, POD_CONTROLLERS)) return { autogen: true }
  }
  return undefined
}

function exceptionFor(exceptions: K8sObject[], p: K8sObject, rule: string, obj: K8sObject): K8sObject | undefined {
  return exceptions.find(
    (e) =>
      (e.spec?.exceptions ?? []).some((x: { policyName: string; ruleNames?: string[] }) => x.policyName === policyName(p) && (!x.ruleNames?.length || x.ruleNames.includes(rule))) &&
      (e.spec?.match?.any ?? []).some((b: { resources?: Match }) => matchesResources(obj, b.resources ?? {}, b.resources?.kinds ?? [])),
  )
}

/**
 * Whether the fake's registry has a keyless signature for `image`, and by
 * which workflow: payments tags on main (`x.y.z`) are signed by the release
 * workflow on main, release candidates by the one on their release branch,
 * anything else not at all.
 */
function signatureOf(image: string): string | undefined {
  const tag = image.split(":").pop() ?? ""
  if (/^\d+\.\d+\.\d+$/.test(tag)) return `${RELEASE_WORKFLOW}@refs/heads/main`
  const rc = tag.match(/^(\d+\.\d+)\.\d+-rc\.\d+$/)
  return rc ? `${RELEASE_WORKFLOW}@refs/heads/release/${rc[1]}` : undefined
}

function verifyImages(rule: Rule, podSpec: Record<string, unknown> | undefined): { ok: boolean; message: string; enforce: boolean } | undefined {
  const images: string[] = ((podSpec?.containers as { image: string }[] | undefined) ?? []).map((c) => c.image)
  let enforce = false
  for (const v of rule.verifyImages ?? []) {
    const refs: string[] = v.imageReferences ?? []
    const keyless = v.attestors?.[0]?.entries?.[0]?.keyless ?? {}
    enforce ||= v.failureAction === "Enforce"
    for (const image of images.filter((i) => refs.some((r) => glob(r, i)))) {
      const signer = signatureOf(image)
      if (!signer) return { ok: false, enforce, message: `failed to verify image ${image}: .attestors[0].entries[0].keyless: no signatures found` }
      if (!glob(keyless.subject ?? "*", signer)) {
        return { ok: false, enforce, message: `failed to verify image ${image}: .attestors[0].entries[0].keyless: subject mismatch: expected ${keyless.subject}, received ${signer}` }
      }
    }
    const verified = images.filter((i) => refs.some((r) => glob(r, i)))
    if (!verified.length) return undefined
    return { ok: true, enforce, message: `verified image signatures for ${verified.join(", ")}` }
  }
  return undefined
}

/**
 * Evaluates `obj` against every policy that applies to it, as Kyverno does at
 * admission and in background scans: validate patterns and image signatures.
 * Rules the engine can't evaluate (CEL, preconditions, API calls) are left
 * out rather than guessed.
 */
export function evaluate(obj: K8sObject, policies: K8sObject[], exceptions: K8sObject[]): Finding[] {
  if (FILTERED_NAMESPACES.includes(obj.metadata.namespace ?? "") || (obj.kind === "Namespace" && FILTERED_NAMESPACES.includes(obj.metadata.name))) return []
  const out: Finding[] = []
  for (const p of policies) {
    if (p.kind === "Policy" && p.metadata.namespace !== obj.metadata.namespace) continue
    const scored = p.metadata.annotations?.["policies.kyverno.io/scored"] !== "false"
    for (const rule of (p.spec?.rules ?? []) as Rule[]) {
      const target = ruleTarget(rule, obj)
      if (!target || rule.preconditions) continue
      const name = target.autogen ? `autogen-${rule.name}` : rule.name
      // The pattern for a Pod applies to a controller's pod template.
      const subject = target.autogen ? obj.spec?.template : obj
      const at = target.autogen ? "/spec/template/" : "/"
      let check: { ok: boolean; message: string; enforce: boolean } | undefined
      if (rule.validate?.pattern) {
        const failedAt = mismatch(subject, rule.validate.pattern, at)
        check = {
          ok: !failedAt,
          enforce: rule.validate.failureAction === "Enforce",
          message: failedAt ? `validation error: ${rule.validate.message} rule ${name} failed at path ${failedAt}` : `validation rule '${name}' passed.`,
        }
      } else if (rule.verifyImages) {
        check = verifyImages(rule, subject?.spec)
      }
      if (!check) continue
      const exception = exceptionFor(exceptions, p, name, obj)
      if (exception) {
        out.push({ policy: p, rule: name, result: "skip", message: `rule is skipped due to policy exception ${exception.metadata.namespace}/${exception.metadata.name}`, blocks: false, exception: exception.metadata.name })
        continue
      }
      out.push({ policy: p, rule: name, result: check.ok ? "pass" : scored ? "fail" : "warn", message: check.message, blocks: !check.ok && check.enforce })
    }
  }
  return out
}

/** The report Kyverno keeps for one resource, named by its UID and owned by it. Identity fields are the caller's. */
export function policyReport(obj: K8sObject, findings: Finding[], now = Date.now()): K8sObject {
  const summary = { pass: 0, fail: 0, warn: 0, error: 0, skip: 0 }
  for (const f of findings) summary[f.result]++
  return {
    apiVersion: REPORT_API,
    kind: obj.metadata.namespace ? "PolicyReport" : "ClusterPolicyReport",
    metadata: {
      name: obj.metadata.uid!,
      ...(obj.metadata.namespace ? { namespace: obj.metadata.namespace } : {}),
      labels: { "app.kubernetes.io/managed-by": "kyverno" },
      ownerReferences: [{ ...ownerRef(obj), controller: false }],
    },
    scope: { apiVersion: obj.apiVersion, kind: obj.kind, name: obj.metadata.name, ...(obj.metadata.namespace ? { namespace: obj.metadata.namespace } : {}), uid: obj.metadata.uid },
    results: findings.map((f) => ({
      source: "kyverno",
      policy: f.policy.metadata.name,
      rule: f.rule,
      result: f.result,
      scored: f.policy.metadata.annotations?.["policies.kyverno.io/scored"] !== "false",
      severity: f.policy.metadata.annotations?.["policies.kyverno.io/severity"],
      category: f.policy.metadata.annotations?.["policies.kyverno.io/category"],
      message: f.message,
      ...(f.exception ? { properties: { exceptions: f.exception } } : {}),
      timestamp: { seconds: Math.floor(now / 1000), nanos: 0 },
    })),
    summary,
  }
}

/** A ready policy's status: its rule counts and the rules generated for pod controllers. */
export function policyStatus(p: K8sObject, at: string): Record<string, unknown> {
  const rules: Rule[] = p.spec?.rules ?? []
  const count = (key: string) => rules.filter((r) => r[key]).length
  const onPods = rules.filter((r) => (r.match?.any ?? []).some((b: { resources?: Match }) => b.resources?.kinds?.includes("Pod")))
  return {
    conditions: [{ type: "Ready", status: "True", reason: "Succeeded", message: "Ready", lastTransitionTime: at }],
    rulecount: { validate: count("validate"), generate: count("generate"), mutate: count("mutate"), verifyimages: count("verifyImages") },
    autogen: {
      rules: onPods.flatMap((r) => [
        { name: `autogen-${r.name}`, match: { any: [{ resources: { kinds: POD_CONTROLLERS } }] } },
        { name: `autogen-cronjob-${r.name}`, match: { any: [{ resources: { kinds: ["CronJob"] } }] } },
      ]),
    },
  }
}

/** The event Kyverno records on a policy when it turns a request away. */
export function blockedEvent(ctx: BuildCtx, f: Finding, obj: K8sObject, opts: { count?: number; ageMs?: number; firstAgeMs?: number } = {}): K8sObject {
  const what = `${obj.kind} ${obj.metadata.namespace ? `${obj.metadata.namespace}/` : ""}${obj.metadata.name}`
  return makeEvent(ctx, f.policy, "Warning", "PolicyViolation", `${what}: [${f.rule}] fail (blocked); ${f.message}`, { ageMs: 0, ...opts, source: "kyverno-admission" })
}

/** The event a background scan records on a resource that fails a rule. */
export function violationEvent(ctx: BuildCtx, f: Finding, obj: K8sObject, opts: { count?: number; ageMs?: number; firstAgeMs?: number } = {}): K8sObject {
  return makeEvent(ctx, obj, "Warning", "PolicyViolation", `policy ${policyName(f.policy)}/${f.rule} fail: ${f.message}`, { ageMs: 0, ...opts, source: "kyverno-scan" })
}

// ---------------------------------------------------------------- the fleet's policies

const onPods = { any: [{ resources: { kinds: ["Pod"] } }] }

function clusterPolicy(
  ctx: BuildCtx,
  name: string,
  ageMs: number,
  a: { title: string; category: string; severity: string; subject: string; description: string; scored?: boolean },
  rules: Rule[],
): K8sObject {
  return {
    apiVersion: API,
    kind: "ClusterPolicy",
    metadata: meta(ctx, name, undefined, ageMs, {
      labels: { "app.kubernetes.io/part-of": "platform-policies" },
      annotations: {
        "policies.kyverno.io/title": a.title,
        "policies.kyverno.io/category": a.category,
        "policies.kyverno.io/severity": a.severity,
        "policies.kyverno.io/subject": a.subject,
        "policies.kyverno.io/description": a.description,
        ...(a.scored === false ? { "policies.kyverno.io/scored": "false" } : {}),
      },
    }),
    spec: { admission: true, background: true, rules },
  }
}

export function kyvernoObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === KYVERNO_NS)) return []
  const r = ctx.r
  const out: K8sObject[] = []
  const age = Math.max(3, c.ageDays - 3) * DAY
  const prod = c.spec.environment === "production"
  const has = (ns: string) => c.namespaces.some((n) => n.name === ns)

  const policies: K8sObject[] = [
    clusterPolicy(
      ctx,
      "disallow-privileged-containers",
      age,
      {
        title: "Disallow Privileged Containers",
        category: "Pod Security Standards (Baseline)",
        severity: "high",
        subject: "Pod",
        description: "Privileged mode disables most security mechanisms and must not be allowed.",
      },
      [
        {
          name: "privileged-containers",
          match: onPods,
          validate: {
            failureAction: "Enforce",
            message: "Privileged mode is disallowed. The fields spec.containers[*].securityContext.privileged and spec.initContainers[*].securityContext.privileged must be unset or set to `false`.",
            pattern: {
              spec: {
                "=(initContainers)": [{ "=(securityContext)": { "=(privileged)": "false" } }],
                containers: [{ "=(securityContext)": { "=(privileged)": "false" } }],
              },
            },
          },
        },
      ],
    ),
    clusterPolicy(
      ctx,
      "disallow-host-namespaces",
      age,
      {
        title: "Disallow Host Namespaces",
        category: "Pod Security Standards (Baseline)",
        severity: "high",
        subject: "Pod",
        description: "Host namespaces (process ID, IPC and network) give access to shared information and can be used to escalate privileges.",
      },
      [
        {
          name: "host-namespaces",
          match: onPods,
          validate: {
            failureAction: "Enforce",
            message: "Sharing the host namespaces is disallowed. The fields spec.hostNetwork, spec.hostIPC, and spec.hostPID must be unset or set to `false`.",
            pattern: { spec: { "=(hostPID)": "false", "=(hostIPC)": "false", "=(hostNetwork)": "false" } },
          },
        },
      ],
    ),
    clusterPolicy(
      ctx,
      "disallow-latest-tag",
      age,
      {
        title: "Disallow Latest Tag",
        category: "Best Practices",
        severity: "medium",
        subject: "Pod",
        description: "Images must be pinned to a version: `latest` (or no tag) changes under a running workload and can't be rolled back.",
      },
      [
        {
          name: "require-image-tag",
          match: onPods,
          validate: { failureAction: prod ? "Enforce" : "Audit", message: "An image tag is required.", pattern: { spec: { containers: [{ image: "*:*" }] } } },
        },
        {
          name: "validate-image-tag",
          match: onPods,
          validate: { failureAction: prod ? "Enforce" : "Audit", message: "Using a mutable image tag e.g. 'latest' is not allowed.", pattern: { spec: { containers: [{ image: "!*:latest" }] } } },
        },
      ],
    ),
    clusterPolicy(
      ctx,
      "restrict-image-registries",
      9 * DAY,
      {
        title: "Restrict Image Registries",
        category: "Best Practices",
        severity: "medium",
        subject: "Pod",
        description: "Images must come from a registry the platform mirrors and scans. In Audit while the last Docker Hub images move to the ghcr.io mirror.",
      },
      [
        {
          name: "validate-registries",
          match: onPods,
          validate: {
            failureAction: "Audit",
            message: "Images must come from an approved registry: ghcr.io, registry.k8s.io, quay.io or docker.elastic.co.",
            pattern: {
              spec: {
                "=(initContainers)": [{ image: "ghcr.io/* | registry.k8s.io/* | quay.io/* | docker.elastic.co/*" }],
                containers: [{ image: "ghcr.io/* | registry.k8s.io/* | quay.io/* | docker.elastic.co/*" }],
              },
            },
          },
        },
      ],
    ),
    clusterPolicy(
      ctx,
      "require-pod-probes",
      21 * DAY,
      {
        title: "Require Pod Probes",
        category: "Best Practices",
        severity: "medium",
        subject: "Pod",
        description: "Liveness and readiness probes let Kubernetes restart stuck containers and keep traffic away from ones that aren't ready. Not scored: failures are warnings.",
        scored: false,
      },
      [
        {
          name: "validate-probes",
          match: onPods,
          validate: {
            failureAction: "Audit",
            message: "Liveness and readiness probes are required.",
            pattern: { spec: { containers: [{ livenessProbe: { periodSeconds: ">0" }, readinessProbe: { periodSeconds: ">0" } }] } },
          },
        },
      ],
    ),
    clusterPolicy(
      ctx,
      "require-namespace-owner",
      age,
      {
        title: "Require Namespace Owner",
        category: "Multi-Tenancy",
        severity: "medium",
        subject: "Namespace",
        description: "Every namespace names the team that owns it in a `team` label: access, cost and alerts are routed by it.",
      },
      [
        {
          name: "check-team-label",
          match: { any: [{ resources: { kinds: ["Namespace"] } }] },
          validate: { failureAction: "Enforce", message: "Every namespace needs a `team` label naming its owner.", pattern: { metadata: { labels: { team: "?*" } } } },
        },
      ],
    ),
    clusterPolicy(
      ctx,
      "add-safe-to-evict",
      age,
      {
        title: "Add Safe To Evict",
        category: "Other",
        severity: "low",
        subject: "Pod",
        description: "Marks pods with emptyDir or hostPath volumes safe to evict, so the cluster autoscaler can still scale their nodes down.",
      },
      [
        {
          name: "annotate-empty-dir",
          match: onPods,
          mutate: {
            patchStrategicMerge: {
              metadata: { annotations: { "+(cluster-autoscaler.kubernetes.io/safe-to-evict)": "true" } },
              spec: { volumes: [{ "<(emptyDir)": {} }] },
            },
          },
        },
      ],
    ),
  ]

  if (has("payments")) {
    policies.push({
      apiVersion: API,
      kind: "Policy",
      metadata: meta(ctx, "verify-image-signatures", "payments", age - 7 * DAY, {
        labels: { team: "team-payments" },
        annotations: {
          "policies.kyverno.io/title": "Verify Image Signatures",
          "policies.kyverno.io/category": "Supply Chain Security",
          "policies.kyverno.io/severity": "high",
          "policies.kyverno.io/subject": "Pod",
          "policies.kyverno.io/description": "Payments images must be signed by the release workflow on main. Enforced in production; audited elsewhere so release candidates can be tested.",
        },
      }),
      spec: {
        admission: true,
        background: true,
        webhookTimeoutSeconds: 30,
        rules: [
          {
            name: "verify-signature",
            match: onPods,
            verifyImages: [
              {
                imageReferences: ["ghcr.io/acme/payments-*"],
                failureAction: prod ? "Enforce" : "Audit",
                mutateDigest: true,
                verifyDigest: true,
                attestors: [{ entries: [{ keyless: { subject: `${RELEASE_WORKFLOW}@refs/heads/main`, issuer: SIGNING_ISSUER, rekor: { url: "https://rekor.sigstore.dev" } } }] }],
              },
            ],
          },
        ],
      },
    })
  }
  for (const p of policies) p.status = policyStatus(p, ago(Math.min(age, r.int(2, 20) * DAY)))

  const exceptions: K8sObject[] = []
  if (has("monitoring")) {
    exceptions.push({
      apiVersion: EXCEPTION_API,
      kind: "PolicyException",
      metadata: meta(ctx, "node-exporter-host-namespaces", KYVERNO_NS, age - DAY, {
        annotations: { "kyverno.io/description": "node-exporter reads the host's network and process statistics, which needs the host's namespaces." },
      }),
      spec: {
        exceptions: [{ policyName: "disallow-host-namespaces", ruleNames: ["host-namespaces", "autogen-host-namespaces"] }],
        match: { any: [{ resources: { kinds: ["Pod", "DaemonSet"], namespaces: ["monitoring"], names: ["node-exporter*"] } }] },
      },
    })
  }
  if (has("search")) {
    exceptions.push({
      apiVersion: EXCEPTION_API,
      kind: "PolicyException",
      metadata: meta(ctx, "elasticsearch-sysctl-init", KYVERNO_NS, age - 2 * DAY, {
        annotations: { "kyverno.io/description": "Elasticsearch's init container raises vm.max_map_count on its node, which needs a privileged container." },
      }),
      spec: {
        exceptions: [{ policyName: "disallow-privileged-containers", ruleNames: ["privileged-containers", "autogen-privileged-containers"] }],
        match: { any: [{ resources: { kinds: ["Pod", "StatefulSet"], namespaces: ["search"], names: ["elasticsearch*"] } }] },
      },
    })
  }
  out.push(...policies, ...exceptions)

  // ---------------------------------------------------------------- reports

  for (const obj of objs.filter((o) => EVALUATED_KINDS.includes(o.kind))) {
    const findings = evaluate(obj, policies, exceptions)
    if (!findings.length) continue
    const scanned = Date.now() - r.int(2, 55) * MIN
    const body = policyReport(obj, findings, scanned)
    const created = Math.min(Date.now() - new Date(obj.metadata.creationTimestamp!).getTime(), age)
    out.push({ ...body, metadata: { ...meta(ctx, body.metadata.name, body.metadata.namespace, created - 5000), ...body.metadata } })
    for (const f of findings.filter((f) => f.result === "fail")) {
      const since = Math.min(created, r.int(3, 9) * DAY)
      out.push(violationEvent(ctx, f, obj, { count: Math.max(2, Math.floor(since / HOUR)), ageMs: Date.now() - scanned, firstAgeMs: since }))
    }
  }

  // Requests admission turned away: objects that never made it into the cluster.
  const attempt = (kind: string, ns: string, name: string, image: string): K8sObject => ({
    apiVersion: "apps/v1",
    kind,
    metadata: { name, namespace: ns },
    spec: { template: { spec: { containers: [{ name, image }] } } },
  })
  const blocked = (obj: K8sObject, opts: { count: number; ageMs: number; firstAgeMs: number }) => {
    for (const f of evaluate(obj, policies, exceptions).filter((f) => f.blocks)) out.push(blockedEvent(ctx, f, obj, opts))
  }
  if (c.name === "prod-us-east-1" && has("storefront")) {
    blocked(attempt("Deployment", "storefront", "storefront-web-debug", "ghcr.io/acme/storefront-web:latest"), { count: 4, ageMs: 38 * MIN, firstAgeMs: 52 * MIN })
  }
  if (c.name === "prod-eu-west-1" && has("payments")) {
    blocked(attempt("Deployment", "payments", "payments-api-hotfix", "ghcr.io/acme/payments-api:3.8.3-hotfix.1"), { count: 2, ageMs: 3 * HOUR, firstAgeMs: 3 * HOUR + 6 * MIN })
  }
  return out
}
