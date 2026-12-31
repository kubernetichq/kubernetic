// Flux on every reachable cluster: bootstrapped from the fleet repo, it runs
// the platform layer (ingress-nginx, metrics-server, cert-manager from its OCI
// chart, and Argo CD itself on the hub) while Argo CD delivers the apps. A few things are broken so the UI has
// something to show: a Kustomization whose path went missing on staging, a
// Helm upgrade that timed out in prod-us, and a suspended dev cluster.

import { parseApiVersion } from "@/lib/k8s"
import { ARGO_WORKFLOWS_NS } from "./argoWorkflows"
import { TEKTON_NS } from "./tekton"
import { isAnalysisTemplate, ROLLOUTS_NS } from "./rollouts"
import { TRIVY_NS } from "./trivy"
import { GATEKEEPER_NS, isConstraint, isConstraintTemplate } from "./gatekeeper"
import { isCollector, OTEL_NS, OTEL_OPERATOR_NS } from "./opentelemetry"
import type { K8sObject } from "../../types"
import { fluxControllerOf } from "../fluxLogs"
import { makeEvent, makePod, makeReplicaSet, makeWorkload, meta, workloadStatus, type BuildCtx, type WorkloadSeed } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import { PART_OF_FLUX, shortName, type ClusterSeed } from "./fleet"

const NS = "flux-system"
const REPO = "ssh://git@github.com/acme/fleet"

/** Objects nothing else creates, so no GitOps tool applied them. */
const NOT_APPLIED = new Set(["Event", "Pod", "ReplicaSet", "PersistentVolumeClaim", "ServiceAccount", "Namespace", "EndpointSlice", "Backup", "Experiment", "PipelineRun", "TaskRun", "Workflow"])

/** The top-level objects in a namespace that a GitOps tool would have applied. */
export function appliedIn(objs: K8sObject[], ns: string): K8sObject[] {
  return objs.filter((o) => o.metadata.namespace === ns && !o.metadata.ownerReferences?.length && !NOT_APPLIED.has(o.kind) && o.metadata.name !== "kube-root-ca.crt")
}

/** Flux's inventory entry: `<namespace>_<name>_<group>_<Kind>` plus the version. */
function entry(o: K8sObject) {
  const { group, version } = parseApiVersion(o.apiVersion)
  return { id: `${o.metadata.namespace ?? ""}_${o.metadata.name}_${group}_${o.kind}`, v: version }
}

/**
 * Flux labels what it applies with the Kustomization or HelmRelease that
 * applied it (`<group>/name`, `<group>/namespace`); the first to apply an object keeps it.
 */
function labelOrigin(o: K8sObject, group: string, name: string) {
  if (Object.keys(o.metadata.labels ?? {}).some((k) => k.endsWith(".toolkit.fluxcd.io/name"))) return
  o.metadata.labels = { ...o.metadata.labels, [`${group}/name`]: name, [`${group}/namespace`]: NS }
}

/**
 * Image automation for the teams' own images: Flux scans each repository,
 * resolves a policy to the newest allowed tag (prereleases outside
 * production) and commits it to the fleet repo. prod-us can't pull
 * payments-api's tags, so its policy is stuck on what it last resolved.
 */
function imageAutomation(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[], age: number): K8sObject[] {
  // Its own random stream, so adding it doesn't change what the rest generates.
  const g: BuildCtx = { ...ctx, r: rng(`image-automation:${c.name}`) }
  const r = g.r
  const images = new Map<string, string>()
  for (const d of objs.filter((o) => o.kind === "Deployment" && !o.metadata.name.endsWith("-canary"))) {
    const [repo, tag] = (d.spec.template.spec.containers[0].image as string).split(":")
    if (repo.startsWith("ghcr.io/acme/") && !images.has(repo)) images.set(repo, tag)
  }
  if (!images.size) return []
  const production = c.spec.environment === "production"
  const labels = { "kustomize.toolkit.fluxcd.io/name": "flux-system", "kustomize.toolkit.fluxcd.io/namespace": NS }
  const out: K8sObject[] = []
  for (const [repo, tag] of images) {
    const name = repo.split("/").pop()!
    const failing = c.name === "prod-us-east-1" && name === "payments-api"
    const scanned = ago(r.int(1, 5) * MIN)
    const tags = r.int(20, 180)
    const [major, minor, patch] = tag.replace(/-.*/, "").split(".").map(Number)
    const previous = patch > 0 ? `${major}.${minor}.${patch - 1}` : `${major}.${Math.max(0, minor - 1)}.0`
    out.push({
      apiVersion: "image.toolkit.fluxcd.io/v1",
      kind: "ImageRepository",
      metadata: meta(g, name, NS, age, { labels }),
      spec: { image: repo, interval: "5m0s", secretRef: { name: "ghcr-auth" } },
      status: failing
        ? { conditions: [ready(false, "AuthenticationFailed", `failed to get tags for ${repo}: GET https://ghcr.io/token?scope=repository%3Aacme%2F${name}%3Apull: UNAUTHORIZED: authentication required`, ago(3 * HOUR))], observedGeneration: 1 }
        : {
            canonicalImageName: repo,
            lastScanResult: { scanTime: scanned, tagCount: tags, latestTags: [tag, previous] },
            conditions: [ready(true, "Succeeded", `successful scan: found ${tags} tags`, scanned)],
            observedGeneration: 1,
          },
    })
    out.push({
      apiVersion: "image.toolkit.fluxcd.io/v1",
      kind: "ImagePolicy",
      metadata: meta(g, name, NS, age, { labels }),
      spec: { imageRepositoryRef: { name }, policy: { semver: { range: production ? ">=1.0.0" : ">=1.0.0-0" } } },
      status: {
        latestRef: { name: repo, tag },
        observedPreviousRef: { name: repo, tag: previous },
        conditions: failing
          ? [ready(false, "DependencyNotReady", `retrying in 30s, error: referenced ImageRepository '${name}' is not ready`, ago(3 * HOUR))]
          : [ready(true, "Succeeded", `Latest image tag for ${repo} resolved to ${tag} (previously ${repo}:${previous})`, ago(r.int(2, 96) * HOUR))],
        observedGeneration: 1,
      },
    })
  }
  const lastRun = ago(r.int(1, 9) * MIN)
  const commit = Array.from({ length: 40 }, () => "0123456789abcdef"[r.int(0, 15)]).join("")
  out.push({
    apiVersion: "image.toolkit.fluxcd.io/v1",
    kind: "ImageUpdateAutomation",
    metadata: meta(g, "apps", NS, age, { labels }),
    spec: {
      interval: "30m0s",
      sourceRef: { kind: "GitRepository", name: "flux-system" },
      git: { checkout: { ref: { branch: "main" } }, commit: { author: { name: "fluxcdbot", email: "fluxcdbot@acme.io" }, messageTemplate: "Automated image update" }, push: { branch: "main" } },
      update: { path: `./apps/${shortName(c.name)}`, strategy: "Setters" },
    },
    status: {
      lastAutomationRunTime: lastRun,
      lastPushCommit: commit,
      lastPushTime: ago(r.int(2, 96) * HOUR),
      observedPolicies: Object.fromEntries([...images].map(([repo, tag]) => [repo.split("/").pop()!, { name: repo, tag }])),
      conditions: [ready(true, "Succeeded", "repository up-to-date", lastRun)],
      observedGeneration: 1,
    },
  })
  return out
}

/**
 * The newer sources, each from its own random stream so adding them doesn't
 * change what the rest generates: cert-manager's chart pulled straight from
 * its OCI repository (a HelmRelease `chartRef`, no HelmRepository or
 * HelmChart), and on the hub a bucket of shared config and source-watcher
 * splitting the fleet repo into an external artifact for Argo CD's config.
 */
function newerSources(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[], age: number): K8sObject[] {
  const g: BuildCtx = { ...ctx, r: rng(`flux-sources:${c.name}`) }
  const r = g.r
  const hex = (n: number) => Array.from({ length: n }, () => "0123456789abcdef"[r.int(0, 15)]).join("")
  const labels = { "kustomize.toolkit.fluxcd.io/name": "flux-system", "kustomize.toolkit.fluxcd.io/namespace": NS }
  const out: K8sObject[] = []
  const obj = (apiVersion: string, kind: string, name: string, spec: unknown, status: unknown) => {
    out.push({ apiVersion, kind, metadata: meta(g, name, NS, age, { labels }), spec, status })
  }

  const certManager = objs.find((o) => o.kind === "Deployment" && o.metadata.namespace === "cert-manager" && o.metadata.name === "cert-manager")
  if (certManager) {
    const tag = (certManager.spec.template.spec.containers[0].image as string).split(":")[1]
    const digest = `sha256:${hex(64)}`
    const fetched = ago(r.int(2, 9) * DAY)
    for (const o of objs.filter((x) => x.metadata.namespace === "cert-manager" && x.kind === "Deployment")) labelOrigin(o, "helm.toolkit.fluxcd.io", "cert-manager")
    obj("source.toolkit.fluxcd.io/v1", "OCIRepository", "cert-manager", {
      interval: "12h0m0s",
      url: "oci://quay.io/jetstack/charts/cert-manager",
      ref: { tag },
      layerSelector: { mediaType: "application/vnd.cncf.helm.chart.content.v1.tar+gzip", operation: "copy" },
    }, {
      artifact: { revision: `${tag}@${digest}`, digest: `sha256:${hex(64)}`, lastUpdateTime: fetched },
      conditions: [ready(true, "Succeeded", `stored artifact for digest '${tag}@${digest}'`, fetched)],
      observedGeneration: 1,
    })
    const deployed = ago(r.int(2, 9) * DAY)
    obj("helm.toolkit.fluxcd.io/v2", "HelmRelease", "cert-manager", {
      interval: "30m0s",
      releaseName: "cert-manager",
      targetNamespace: "cert-manager",
      chartRef: { kind: "OCIRepository", name: "cert-manager" },
      install: { crds: "CreateReplace" },
      upgrade: { crds: "CreateReplace" },
      values: { crds: { enabled: true } },
    }, {
      lastAttemptedRevision: tag,
      // No inventory: Flux writes one from the first upgrade of a helm-controller that keeps it.
      history: [
        { chartName: "cert-manager", chartVersion: tag, appVersion: tag, status: "deployed", action: "upgrade", version: 2, firstDeployed: ago(age), lastDeployed: deployed },
        { chartName: "cert-manager", chartVersion: "v1.17.4", appVersion: "v1.17.4", status: "superseded", action: "install", version: 1, firstDeployed: ago(age), lastDeployed: ago(age) },
      ],
      conditions: [
        ready(true, "UpgradeSucceeded", `Helm upgrade succeeded for release cert-manager/cert-manager.v2 with chart cert-manager@${tag}`, deployed),
        { type: "Released", status: "True", reason: "UpgradeSucceeded", message: `Helm upgrade succeeded for release cert-manager/cert-manager.v2 with chart cert-manager@${tag}`, lastTransitionTime: deployed },
      ],
      observedGeneration: 1,
    })
  }

  if (c.spec.environment !== "management") return out
  const etag = hex(32)
  const pulled = ago(r.int(5, 50) * MIN)
  obj("source.toolkit.fluxcd.io/v1", "Bucket", "platform-config", { interval: "10m0s", provider: "gcp", bucketName: "acme-platform-config", endpoint: "storage.googleapis.com", prefix: `${shortName(c.name)}/` }, {
    artifact: { revision: `sha256:${etag}`, digest: `sha256:${hex(64)}`, lastUpdateTime: ago(r.int(1, 6) * DAY) },
    conditions: [ready(true, "Succeeded", `stored artifact for revision 'sha256:${etag}'`, pulled)],
    observedGeneration: 1,
  })
  const revision = `main@sha1:${hex(40)}`
  const built = ago(r.int(10, 50) * MIN)
  obj("source.extensions.fluxcd.io/v1beta1", "ArtifactGenerator", "argocd-config", {
    sources: [{ alias: "fleet", kind: "GitRepository", name: "flux-system" }],
    artifacts: [{ name: "argocd-config", originRevision: "@fleet", copy: [{ from: "@fleet/argocd/**", to: "@artifact/" }] }],
  }, {
    inventory: [{ name: "argocd-config", namespace: NS, digest: `sha256:${hex(64)}`, filename: `${hex(8)}.tar.gz` }],
    lastHandledReconcileAt: built,
    conditions: [ready(true, "Succeeded", "reconciliation succeeded, generated 1 artifact(s)", built)],
    observedGeneration: 1,
  })
  obj("source.toolkit.fluxcd.io/v1", "ExternalArtifact", "argocd-config", {
    sourceRef: { apiVersion: "source.extensions.fluxcd.io/v1beta1", kind: "ArtifactGenerator", name: "argocd-config", namespace: NS },
  }, {
    artifact: { revision, digest: `sha256:${hex(64)}`, lastUpdateTime: built },
    conditions: [ready(true, "Succeeded", `stored artifact for revision '${revision}'`, built)],
  })
  return out
}

/**
 * The optional controllers, whose objects the two above are: image automation's
 * everywhere, source-watcher on the hub. On their own random stream, as those are.
 */
function optionalControllers(c: ClusterSeed, ctx: BuildCtx, age: number): K8sObject[] {
  const g: BuildCtx = { ...ctx, r: rng(`flux-controllers:${c.name}`) }
  const seeds: WorkloadSeed[] = [
    ["image-reflector-controller", "v1.3.1"],
    ["image-automation-controller", "v1.3.1"],
    ...(c.spec.environment === "management" ? [["source-watcher", "v2.3.2"]] : []),
  ].map(([name, version]) => ({ name, kind: "Deployment", image: `ghcr.io/fluxcd/${name}:${version}`, replicas: 1, component: name, cpu: "100m", memory: "64Mi", labels: PART_OF_FLUX }))
  return seeds.flatMap((w) => {
    const deployment = makeWorkload(g, NS, w, "platform", age)
    const rs = makeReplicaSet(g, deployment, g.r.hash(10), 1, age)
    const pod = makePod(g, rs, rs.spec.template, `${rs.metadata.name}-${g.r.hash(5)}`, "Running", g.r.int(1, 9) * DAY)
    workloadStatus(rs, [pod])
    workloadStatus(deployment, [pod])
    return [deployment, rs, pod]
  })
}

/** What each controller last said of what it reconciled in the last hour, which is as long as events are kept. */
function fluxEvents(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  const g: BuildCtx = { ...ctx, r: rng(`flux-events:${c.name}`) }
  const out: K8sObject[] = []
  for (const o of objs) {
    const source = fluxControllerOf(o)
    const at = o.status?.conditions?.find((x: { type: string }) => x.type === "Ready")
    if (!source || !at) continue
    const age = Date.now() - Date.parse(at.lastTransitionTime)
    if (at.status !== "True") {
      out.push(makeEvent(g, o, "Warning", at.reason, at.message, { count: g.r.int(4, 30), ageMs: g.r.int(1, 9) * MIN, firstAgeMs: Math.min(age, HOUR), source }))
    } else if (o.kind === "Kustomization") {
      out.push(makeEvent(g, o, "Normal", at.reason, `Reconciliation finished in ${g.r.int(120, 990)}.${g.r.int(100_000, 999_999)}ms, next run in ${o.spec.interval}`, { count: 6, ageMs: age, firstAgeMs: HOUR, source }))
    } else if (age < HOUR && o.kind === "GitRepository") {
      out.push(makeEvent(g, o, "Normal", "NewArtifact", `stored artifact for commit 'Merge pull request #${g.r.int(400, 900)}'`, { ageMs: age, source }))
    }
  }
  return out
}

/** Inventory entries of what a chart installed, as helm-controller lists them. */
const METRICS_SERVER_INVENTORY = [
  { id: "kube-system_metrics-server_apps_Deployment", v: "v1" },
  { id: "_system:metrics-server_rbac.authorization.k8s.io_ClusterRole", v: "v1" },
  { id: "_system:metrics-server_rbac.authorization.k8s.io_ClusterRoleBinding", v: "v1" },
]

const ready = (ok: boolean, reason: string, message: string, at: string) => ({ type: "Ready", status: ok ? "True" : "False", reason, message, lastTransitionTime: at, observedGeneration: 1 })

export function fluxObjects(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[]): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === NS)) return []
  const r = ctx.r
  const short = shortName(c.name)
  const hex = (n: number) => Array.from({ length: n }, () => "0123456789abcdef"[r.int(0, 15)]).join("")
  const age = Math.max(2, c.ageDays - 1) * DAY
  const revision = `main@sha1:${hex(40)}`
  const synced = ago(r.int(1, 9) * MIN)
  const out: K8sObject[] = []
  const obj = (apiVersion: string, kind: string, name: string, spec: unknown, status: unknown): K8sObject => {
    const o = { apiVersion, kind, metadata: meta(ctx, name, NS, age, { labels: { "kustomize.toolkit.fluxcd.io/name": "flux-system", "kustomize.toolkit.fluxcd.io/namespace": NS } }), spec, status }
    out.push(o)
    return o
  }
  const namespace = (name: string) => objs.find((o) => o.kind === "Namespace" && o.metadata.name === name)

  // Sources
  obj("source.toolkit.fluxcd.io/v1", "GitRepository", "flux-system", { interval: "1m0s", url: REPO, ref: { branch: "main" }, secretRef: { name: "flux-system" } }, {
    artifact: { path: `gitrepository/${NS}/flux-system/${revision.slice(10, 50)}.tar.gz`, revision, digest: `sha256:${hex(64)}`, lastUpdateTime: synced, size: r.int(40_000, 90_000) },
    conditions: [ready(true, "Succeeded", `stored artifact for revision '${revision}'`, synced), { type: "ArtifactInStorage", status: "True", reason: "Succeeded", message: `stored artifact for revision '${revision}'`, lastTransitionTime: synced }],
    observedGeneration: 1,
  })
  const chartDigest = `sha256:${hex(64)}`
  obj("source.toolkit.fluxcd.io/v1", "HelmRepository", "metrics-server", { interval: "24h0m0s", url: "https://kubernetes-sigs.github.io/metrics-server/" }, {
    artifact: { revision: chartDigest, digest: chartDigest, lastUpdateTime: ago(r.int(1, 20) * HOUR) },
    conditions: [ready(true, "Succeeded", `stored artifact: revision '${chartDigest}'`, ago(r.int(1, 20) * HOUR))],
  })
  obj("source.toolkit.fluxcd.io/v1", "HelmChart", `${NS}-metrics-server`, { chart: "metrics-server", version: "3.13.x", sourceRef: { kind: "HelmRepository", name: "metrics-server" }, interval: "24h0m0s", reconcileStrategy: "ChartVersion" }, {
    artifact: { revision: "3.13.0", digest: `sha256:${hex(64)}`, lastUpdateTime: ago(3 * DAY) },
    conditions: [ready(true, "ChartPullSucceeded", "pulled 'metrics-server' chart with version '3.13.0'", ago(3 * DAY))],
  })
  if (c.spec.environment === "management") {
    const tag = "v3.1.5"
    obj("source.toolkit.fluxcd.io/v1", "OCIRepository", "argocd", { interval: "10m0s", url: "oci://ghcr.io/acme/manifests/argocd", ref: { tag } }, {
      artifact: { revision: `${tag}@sha256:${hex(64)}`, digest: `sha256:${hex(64)}`, lastUpdateTime: ago(6 * DAY) },
      conditions: [ready(true, "Succeeded", `stored artifact for digest '${tag}@sha256:…'`, ago(6 * DAY))],
    })
  }

  // Helm: metrics-server, upgraded by Flux; the prod-us upgrade timed out.
  const helmFailed = c.name === "prod-us-east-1"
  for (const o of objs.filter((x) => x.metadata.namespace === "kube-system" && x.metadata.name === "metrics-server" && x.kind === "Deployment")) {
    labelOrigin(o, "helm.toolkit.fluxcd.io", "metrics-server")
  }
  obj(
    "helm.toolkit.fluxcd.io/v2",
    "HelmRelease",
    "metrics-server",
    {
      interval: "30m0s",
      releaseName: "metrics-server",
      targetNamespace: "kube-system",
      chart: { spec: { chart: "metrics-server", version: "3.13.x", sourceRef: { kind: "HelmRepository", name: "metrics-server" } } },
      upgrade: { remediation: { retries: 3 } },
      values: { args: c.spec.provider === "kind" ? ["--kubelet-insecure-tls"] : [], replicas: 1 },
    },
    {
      lastAttemptedRevision: "3.13.0",
      helmChart: `${NS}/${NS}-metrics-server`,
      inventory: { entries: METRICS_SERVER_INVENTORY },
      ...(helmFailed ? { failures: 4, upgradeFailures: 4 } : {}),
      history: [
        { chartName: "metrics-server", chartVersion: "3.13.0", appVersion: "0.8.0", status: helmFailed ? "failed" : "deployed", action: "upgrade", version: helmFailed ? 4 : 3, firstDeployed: ago(age), lastDeployed: ago(helmFailed ? 40 * MIN : 3 * DAY) },
        // A failed upgrade leaves the release before it deployed.
        ...(helmFailed ? [{ chartName: "metrics-server", chartVersion: "3.12.2", appVersion: "0.7.2", status: "deployed", action: "upgrade", version: 3, firstDeployed: ago(age), lastDeployed: ago(age * 0.3) }] : []),
        { chartName: "metrics-server", chartVersion: helmFailed ? "3.12.1" : "3.12.2", appVersion: "0.7.2", status: "superseded", action: "upgrade", version: 2, firstDeployed: ago(age), lastDeployed: ago(age * 0.6) },
      ],
      conditions: helmFailed
        ? [
            ready(false, "UpgradeFailed", "Helm upgrade failed for release kube-system/metrics-server with chart metrics-server@3.13.0: context deadline exceeded", ago(40 * MIN)),
            { type: "Released", status: "False", reason: "UpgradeFailed", message: "Helm upgrade failed: context deadline exceeded", lastTransitionTime: ago(40 * MIN) },
            { type: "Stalled", status: "True", reason: "RetriesExceeded", message: "Failed to upgrade after 3 attempt(s)", lastTransitionTime: ago(25 * MIN) },
          ]
        : [
            ready(true, "UpgradeSucceeded", "Helm upgrade succeeded for release kube-system/metrics-server.v3 with chart metrics-server@3.13.0", ago(3 * DAY)),
            { type: "Released", status: "True", reason: "UpgradeSucceeded", message: "Helm upgrade succeeded for release kube-system/metrics-server.v3 with chart metrics-server@3.13.0", lastTransitionTime: ago(3 * DAY) },
          ],
    },
  )

  // Notifications
  obj("notification.toolkit.fluxcd.io/v1", "Provider", "slack", { type: "slack", channel: c.spec.environment === "production" ? "platform-alerts" : "platform-alerts-nonprod", secretRef: { name: "slack-webhook" } }, {})
  obj(
    "notification.toolkit.fluxcd.io/v1",
    "Alert",
    "platform",
    {
      providerRef: { name: "slack" },
      eventSeverity: c.spec.environment === "production" ? "error" : "info",
      eventSources: [
        { kind: "GitRepository", name: "*" },
        { kind: "Kustomization", name: "*" },
        { kind: "HelmRelease", name: "*" },
      ],
      summary: `Cluster: ${c.name}`,
    },
    {},
  )
  if (c.spec.environment === "management") {
    const path = `/hook/${hex(64)}`
    obj("notification.toolkit.fluxcd.io/v1", "Receiver", "github", { type: "github", events: ["ping", "push"], secretRef: { name: "webhook-token" }, resources: [{ apiVersion: "source.toolkit.fluxcd.io/v1", kind: "GitRepository", name: "flux-system" }] }, {
      webhookPath: path,
      conditions: [ready(true, "Succeeded", `Receiver initialized for path: ${path}`, ago(age))],
    })
  }

  // Kustomizations: the cluster's platform layer.
  const kustomization = (name: string, spec: Record<string, unknown>, applied: K8sObject[], failure?: { reason: string; message: string; attempted: string }) => {
    const applyAt = ago(r.int(2, 50) * MIN)
    for (const o of applied) labelOrigin(o, "kustomize.toolkit.fluxcd.io", name)
    // Its own stream, as all that came later. The last of a revision's runs is the last it handled.
    const h = rng(`flux-history:${c.name}:${name}`)
    const run = (rev: string, result: string, first: string, last: string) => ({
      digest: `sha256:${h.hash(64)}`,
      firstReconciled: first,
      lastReconciled: last,
      lastReconciledDuration: `${h.int(120, 990)}.${h.int(100_000, 999_999)}ms`,
      lastReconciledStatus: result,
      totalReconciliations: Math.max(1, Math.round((Date.parse(last) - Date.parse(first)) / (10 * MIN))),
      metadata: { revision: rev },
    })
    const older = `main@sha1:${Array.from({ length: 40 }, () => "0123456789abcdef"[h.int(0, 15)]).join("")}`
    return obj("kustomize.toolkit.fluxcd.io/v1", "Kustomization", name, { interval: "10m0s", prune: true, timeout: "5m0s", ...spec }, {
      // Flux keeps the last applied inventory when a later build fails.
      inventory: { entries: applied.map(entry) },
      lastAppliedRevision: revision,
      lastAttemptedRevision: failure?.attempted ?? revision,
      lastHandledReconcileAt: applyAt,
      observedGeneration: 1,
      history: [
        ...(failure ? [run(failure.attempted, failure.reason, ago(2 * HOUR), applyAt)] : []),
        run(revision, "ReconciliationSucceeded", ago(26 * HOUR), failure ? ago(2 * HOUR) : applyAt),
        run(older, "ReconciliationSucceeded", ago(4 * DAY), ago(26 * HOUR)),
      ],
      conditions: failure
        ? [ready(false, failure.reason, failure.message, ago(2 * HOUR)), { type: "Healthy", status: "True", reason: "Succeeded", message: "Health check passed", lastTransitionTime: ago(2 * DAY) }]
        : [ready(true, "ReconciliationSucceeded", `Applied revision: ${revision}`, applyAt), { type: "Healthy", status: "True", reason: "Succeeded", message: "Health check passed", lastTransitionTime: applyAt }],
    })
  }
  const git = { kind: "GitRepository", name: "flux-system" }
  const children: K8sObject[] = []
  const ingress = namespace("ingress-nginx")
  const cnpg = namespace("cnpg-system")
  const eso = namespace("external-secrets")
  const kyverno = namespace("kyverno")
  const gatekeeper = namespace(GATEKEEPER_NS)
  const trivy = namespace(TRIVY_NS)
  const rollouts = namespace(ROLLOUTS_NS)
  const tekton = namespace(TEKTON_NS)
  const workflows = namespace(ARGO_WORKFLOWS_NS)
  const otel = namespace(OTEL_OPERATOR_NS)
  const observability = namespace(OTEL_NS)
  const keda = namespace("keda")
  const crossplane = namespace("crossplane-system")
  if (ingress) {
    const attempted = `main@sha1:${hex(40)}`
    children.push(
      kustomization(
        "infrastructure",
        { path: `./infrastructure/${short}`, sourceRef: git, wait: true },
        [
          ingress,
          ...appliedIn(objs, "ingress-nginx"),
          ...(cnpg ? [cnpg, ...appliedIn(objs, "cnpg-system"), ...objs.filter((o) => o.kind === "CustomResourceDefinition" && o.spec.group === "postgresql.cnpg.io")] : []),
          ...(eso ? [eso, ...appliedIn(objs, "external-secrets"), ...objs.filter((o) => (o.kind === "CustomResourceDefinition" && o.spec.group === "external-secrets.io") || ["ClusterSecretStore", "ClusterExternalSecret"].includes(o.kind))] : []),
          // Kyverno, the platform's policies and their exceptions (in its namespace).
          ...(kyverno ? [kyverno, ...appliedIn(objs, "kyverno"), ...objs.filter((o) => (o.kind === "CustomResourceDefinition" && ["kyverno.io", "wgpolicyk8s.io"].includes(o.spec.group)) || o.kind === "ClusterPolicy")] : []),
          // Gatekeeper, its templates and their constraints; the constraints' CRDs it makes itself.
          ...(gatekeeper ? [gatekeeper, ...appliedIn(objs, GATEKEEPER_NS), ...objs.filter((o) => (o.kind === "CustomResourceDefinition" && o.spec.group === "templates.gatekeeper.sh") || isConstraintTemplate(o) || isConstraint(o))] : []),
          // Trivy Operator; its reports are its own.
          ...(trivy ? [trivy, ...appliedIn(objs, TRIVY_NS), ...objs.filter((o) => o.kind === "CustomResourceDefinition" && o.spec.group === "aquasecurity.github.io")] : []),
          // Argo Workflows, and the templates any team may use; the teams' own are their apps'.
          ...(workflows ? [workflows, ...appliedIn(objs, ARGO_WORKFLOWS_NS), ...objs.filter((o) => (o.kind === "CustomResourceDefinition" && o.spec.group === "argoproj.io" && /workflow/.test(o.spec.names.plural)) || o.kind === "ClusterWorkflowTemplate")] : []),
          // Tekton; the teams' Pipelines and Tasks are their apps'.
          ...(tekton ? [tekton, ...appliedIn(objs, TEKTON_NS), ...objs.filter((o) => o.kind === "CustomResourceDefinition" && o.spec.group === "tekton.dev")] : []),
          // Argo Rollouts, and the templates any team may use; the teams' Rollouts are their apps'.
          ...(rollouts ? [rollouts, ...appliedIn(objs, ROLLOUTS_NS), ...objs.filter((o) => (o.kind === "CustomResourceDefinition" && o.spec.group === "argoproj.io" && /^(rollouts|experiments|(cluster)?analysis)/.test(o.spec.names.plural)) || (isAnalysisTemplate(o) && !o.metadata.namespace))] : []),
          // The OpenTelemetry Operator and the platform's collectors; what it makes of them is its own.
          ...(otel && observability ? [otel, ...appliedIn(objs, OTEL_OPERATOR_NS), observability, ...objs.filter((o) => (o.kind === "CustomResourceDefinition" && o.spec.group === "opentelemetry.io") || (isCollector(o) && o.metadata.namespace === OTEL_NS))] : []),
          // KEDA, and what of it is for the whole cluster; the teams' ScaledObjects are their apps'.
          ...(keda ? [keda, ...appliedIn(objs, "keda"), ...objs.filter((o) => (o.kind === "CustomResourceDefinition" && /(^|\.)keda\.sh$/.test(o.spec.group)) || ["ClusterTriggerAuthentication", "ClusterCloudEventSource"].includes(o.kind))] : []),
          // The Secrets Store CSI Driver's types; the teams' classes are their apps'.
          ...objs.filter((o) => o.kind === "CustomResourceDefinition" && o.spec.group === "secrets-store.csi.x-k8s.io"),
          // Karpenter's pools and node classes; the nodes it launches are its own.
          ...objs.filter((o) => (o.kind === "CustomResourceDefinition" && /^karpenter\./.test(o.spec.group)) || (/^karpenter\./.test(o.apiVersion) && o.kind !== "NodeClaim")),
          // Crossplane, its packages and provider configs, and the platform's APIs. XR and managed resource CRDs are Crossplane's own.
          ...(crossplane
            ? [
                crossplane,
                // Package revisions run their own Deployments; only Crossplane's are applied.
                ...appliedIn(objs, "crossplane-system").filter((o) => !/^(upbound|crossplane-contrib)-/.test(o.metadata.name)),
                ...objs.filter(
                  (o) =>
                    (o.kind === "CustomResourceDefinition" && ["apiextensions.crossplane.io", "pkg.crossplane.io"].includes(o.spec.group)) ||
                    ["CompositeResourceDefinition", "Composition", "ClusterProviderConfig"].includes(o.kind) ||
                    (["Provider", "Function"].includes(o.kind) && o.apiVersion.startsWith("pkg.crossplane.io/") && !o.metadata.name.includes("-family-")),
                ),
              ]
            : []),
        ],
        c.name === "staging-eu-west-1"
          ? {
              reason: "BuildFailed",
              attempted,
              message: `kustomize build failed: accumulating resources: accumulation err='accumulating resources from 'ingress-nginx': evalsymlink failure on '/tmp/kustomization-${r.int(100000, 999999)}/infrastructure/staging/ingress-nginx' : lstat /tmp/kustomization-${r.int(100000, 999999)}/infrastructure/staging/ingress-nginx: no such file or directory'`,
            }
          : undefined,
      ),
    )
  }
  const argocd = namespace("argocd")
  if (argocd) {
    children.push(
      kustomization("argocd", { path: "./", sourceRef: { kind: "OCIRepository", name: "argocd" }, targetNamespace: "argocd", ...(ingress ? { dependsOn: [{ name: "infrastructure" }] } : {}), wait: true }, [argocd, ...appliedIn(objs, "argocd")]),
    )
  }
  out.push(...imageAutomation(c, ctx, objs, age))
  out.push(...newerSources(c, ctx, objs, age))
  out.push(...optionalControllers(c, ctx, age))
  // The root Kustomization applies Flux itself and everything above.
  const fluxNs = namespace(NS)!
  const root = kustomization(
    "flux-system",
    { interval: "10m0s", path: `./clusters/${short}`, sourceRef: git, ...(c.spec.environment === "development" ? { suspend: true } : {}) },
    [fluxNs, ...appliedIn(objs, NS), ...out.filter((o) => o.kind !== "HelmChart" && !NOT_APPLIED.has(o.kind))],
  )
  // Its own entry: the root Kustomization applies itself.
  root.status.inventory.entries.push(entry(root))
  // What the metrics-server chart installs cluster-wide, as Helm labels it for the release. After
  // the root's inventory, which doesn't apply it.
  out.push(...helmClusterRbac(c, ctx, objs, age))
  out.push(...fluxEvents(c, ctx, out))
  return out
}

/** The chart's ClusterRole and its binding to the release's ServiceAccount, on its own random stream. */
function helmClusterRbac(c: ClusterSeed, ctx: BuildCtx, objs: K8sObject[], age: number): K8sObject[] {
  if (!objs.some((o) => o.kind === "Deployment" && o.metadata.namespace === "kube-system" && o.metadata.name === "metrics-server")) return []
  const g: BuildCtx = { ...ctx, r: rng(`helm-rbac:${c.name}`) }
  const labels = { "helm.toolkit.fluxcd.io/name": "metrics-server", "helm.toolkit.fluxcd.io/namespace": NS, "app.kubernetes.io/managed-by": "Helm", "app.kubernetes.io/name": "metrics-server" }
  const name = "system:metrics-server"
  return [
    {
      apiVersion: "rbac.authorization.k8s.io/v1",
      kind: "ClusterRole",
      metadata: meta(g, name, undefined, age, { labels }),
      rules: [
        { apiGroups: [""], resources: ["nodes/metrics"], verbs: ["get"] },
        { apiGroups: [""], resources: ["pods", "nodes"], verbs: ["get", "list", "watch"] },
      ],
    },
    {
      apiVersion: "rbac.authorization.k8s.io/v1",
      kind: "ClusterRoleBinding",
      metadata: meta(g, name, undefined, age, { labels }),
      roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "ClusterRole", name },
      subjects: [{ kind: "ServiceAccount", name: "metrics-server", namespace: "kube-system" }],
    },
  ]
}
