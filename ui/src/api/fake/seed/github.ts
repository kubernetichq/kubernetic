// GitHub on the hub, as Crossplane sees it: the acme organization's
// repositories and open pull requests are Repository and PullRequest managed
// resources of provider-upjet-github in the `github` namespace, observed only
// (`managementPolicies: [Observe]`), so nothing here changes GitHub. A
// CronOperation lists the organization and creates one per repository and
// open pull request; the provider then fills in `status.atProvider`. Who a
// pull request is assigned to and whose review it requests isn't in what the
// provider observes, so the operation labels each with
// `github.portal.kubernetic.io/assignee.<login>` and `/reviewer.<login>`,
// which the `github` Page selects by. Logins are the personas' usernames.

import type { K8sObject } from "../../types"
import { meta, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN } from "../rand"
import { available, CROSSPLANE_NS, EXTERNAL_NAME, synced } from "./crossplane"
import type { ClusterSeed } from "./fleet"

export const GITHUB_NS = "github"
const API = "repo.github.m.upbound.io/v1alpha1"
const OWNER = "acme"
const LABELS = "github.portal.kubernetic.io"

interface RepoSeed {
  name: string
  description: string
  language?: string
  visibility?: "public" | "private"
  topics?: string[]
  archived?: boolean
  ageMs: number
}

const REPOS: RepoSeed[] = [
  { name: "storefront", description: "The shop: web and API.", language: "TypeScript", topics: ["storefront"], ageMs: 900 * DAY },
  { name: "payments", description: "Payments API and ledger.", language: "Go", topics: ["payments"], ageMs: 820 * DAY },
  { name: "search", description: "Product search and indexing.", language: "Go", topics: ["search"], ageMs: 610 * DAY },
  { name: "deploy", description: "What Argo CD and Flux deploy to every cluster.", language: "YAML", topics: ["gitops"], ageMs: 700 * DAY },
  { name: "platform-apis", description: "Crossplane XRDs and compositions behind the platform's APIs.", language: "YAML", topics: ["crossplane", "platform"], ageMs: 360 * DAY },
  { name: "terraform-modules", description: "Modules from before Crossplane.", language: "HCL", archived: true, ageMs: 1200 * DAY },
  { name: "docs", description: "Engineering handbook.", language: "MDX", visibility: "public", ageMs: 500 * DAY },
]

interface PullSeed {
  repo: string
  number: number
  title: string
  author: string
  head: string
  base?: string
  draft?: boolean
  closed?: boolean
  labels?: string[]
  assignees?: string[]
  reviewers?: string[]
  ageMs: number
}

const PULLS: PullSeed[] = [
  { repo: "payments", number: 412, title: "Retry ledger writes on serialization failures", author: "sam", head: "ledger-retries", labels: ["bug"], assignees: ["sam"], reviewers: ["alex", "jordan"], ageMs: 5 * HOUR },
  { repo: "payments", number: 409, title: "Move statements export to the new bucket", author: "sam", head: "statements-bucket", assignees: ["sam"], reviewers: ["alex"], ageMs: 2 * DAY },
  { repo: "payments", number: 398, title: "Bump pgx to v5.8", author: "renovate[bot]", head: "renovate/pgx-5.x", labels: ["dependencies"], reviewers: ["sam"], ageMs: 6 * DAY },
  { repo: "storefront", number: 1287, title: "Canary: cache product pages at the edge", author: "morgan", head: "edge-cache", draft: true, assignees: ["morgan"], ageMs: 3 * DAY },
  { repo: "storefront", number: 1291, title: "Fix checkout total when a coupon expires mid-session", author: "morgan", head: "coupon-expiry", labels: ["bug"], assignees: ["morgan"], reviewers: ["sam"], ageMs: 26 * HOUR },
  { repo: "storefront", number: 1279, title: "Update dependency vite to v8", author: "renovate[bot]", head: "renovate/vite-8.x", labels: ["dependencies"], ageMs: 9 * DAY },
  { repo: "search", number: 233, title: "Snapshot before reindexing", author: "jordan", head: "snapshot-before-reindex", assignees: ["jordan"], reviewers: ["alex"], ageMs: 4 * DAY },
  { repo: "deploy", number: 2051, title: "payments: raise the staging quota", author: "sam", head: "payments-staging-quota", assignees: ["alex"], reviewers: ["alex"], ageMs: 90 * MIN },
  { repo: "deploy", number: 2048, title: "Roll prod-us node group to 1.34", author: "alex", head: "prod-us-1-34", assignees: ["alex"], reviewers: ["jordan"], ageMs: 2 * DAY },
  { repo: "deploy", number: 2039, title: "Kyverno: require resource requests in team namespaces", author: "alex", head: "require-requests", draft: true, assignees: ["alex"], ageMs: 11 * DAY },
  { repo: "platform-apis", number: 76, title: "Bucket: let teams pick an encryption key", author: "alex", head: "bucket-kms", assignees: ["alex"], reviewers: ["sam", "jordan"], ageMs: 30 * HOUR },
  { repo: "platform-apis", number: 71, title: "KubernetesCluster: report degraded node groups", author: "jordan", head: "nodegroup-status", closed: true, assignees: ["jordan"], ageMs: 20 * DAY },
  { repo: "docs", number: 158, title: "Runbook: restoring a Postgres cluster from backup", author: "jordan", head: "pg-restore-runbook", labels: ["documentation"], assignees: ["jordan"], reviewers: ["sam"], ageMs: 7 * DAY },
]

/** A login as a label key. Bots' brackets (`renovate[bot]`) aren't valid in one. */
const who = (role: string, logins: string[] | undefined) => Object.fromEntries((logins ?? []).map((l) => [`${LABELS}/${role}.${l.replace(/[^A-Za-z0-9._-]/g, "")}`, "true"]))

export function githubObjects(c: ClusterSeed, ctx: BuildCtx): K8sObject[] {
  if (!c.namespaces.some((n) => n.name === CROSSPLANE_NS)) return []
  const out: K8sObject[] = []
  const age = 120 * DAY
  const at = ago(age - MIN)

  out.push({
    apiVersion: "v1",
    kind: "Namespace",
    metadata: meta(ctx, GITHUB_NS, undefined, age, { labels: { "kubernetes.io/metadata.name": GITHUB_NS, team: "platform" } }),
    spec: { finalizers: ["kubernetes"] },
    status: { phase: "Active" },
  })
  out.push({
    apiVersion: "github.m.upbound.io/v1beta1",
    kind: "ClusterProviderConfig",
    metadata: meta(ctx, OWNER, undefined, age),
    spec: { credentials: { source: "Secret", secretRef: { namespace: CROSSPLANE_NS, name: "github-credentials", key: "credentials" } } },
    status: { users: REPOS.length + PULLS.length },
  })

  const managed = (kind: string, name: string, ageMs: number, external: string, forProvider: Record<string, unknown>, atProvider: Record<string, unknown>, extra: { labels?: Record<string, string>; annotations?: Record<string, string> } = {}): K8sObject => ({
    apiVersion: API,
    kind,
    metadata: meta(ctx, name, GITHUB_NS, Math.min(ageMs, age), { labels: extra.labels, annotations: { [EXTERNAL_NAME]: external, ...extra.annotations } }),
    spec: { managementPolicies: ["Observe"], providerConfigRef: { kind: "ClusterProviderConfig", name: OWNER }, forProvider },
    status: { atProvider, conditions: [synced(at), available(at)] },
  })

  for (const repo of REPOS) {
    const visibility = repo.visibility ?? "private"
    out.push(
      managed("Repository", repo.name, repo.ageMs, repo.name, { name: repo.name }, {
        id: repo.name,
        name: repo.name,
        fullName: `${OWNER}/${repo.name}`,
        description: repo.description,
        htmlUrl: `https://github.com/${OWNER}/${repo.name}`,
        sshCloneUrl: `git@github.com:${OWNER}/${repo.name}.git`,
        httpCloneUrl: `https://github.com/${OWNER}/${repo.name}.git`,
        defaultBranch: "main",
        visibility,
        private: visibility === "private",
        archived: !!repo.archived,
        primaryLanguage: repo.language,
        topics: repo.topics ?? [],
        repoId: ctx.r.int(100_000_000, 999_999_999),
      }),
    )
  }

  for (const pr of PULLS) {
    const base = pr.base ?? "main"
    const opened = Date.now() - pr.ageMs
    out.push(
      managed(
        "PullRequest",
        `${pr.repo}-${pr.number}`,
        pr.ageMs,
        `${pr.repo}:${pr.number}`,
        { owner: OWNER, baseRepository: pr.repo, baseRef: base, headRef: pr.head, title: pr.title },
        {
          id: `${pr.repo}:${pr.number}`,
          owner: OWNER,
          baseRepository: pr.repo,
          number: pr.number,
          title: pr.title,
          state: pr.closed ? "closed" : "open",
          draft: !!pr.draft,
          openedBy: pr.author,
          openedAt: Math.floor(opened / 1000),
          updatedAt: Math.floor((opened + pr.ageMs / 2) / 1000),
          baseRef: base,
          headRef: pr.head,
          labels: pr.labels ?? [],
        },
        {
          labels: { [`${LABELS}/repository`]: pr.repo, ...who("assignee", pr.assignees), ...who("reviewer", pr.reviewers) },
          annotations: {
            [`${LABELS}/opened-at`]: new Date(opened).toISOString(),
            ...(pr.assignees?.length ? { [`${LABELS}/assignees`]: pr.assignees.join(", ") } : {}),
            ...(pr.reviewers?.length ? { [`${LABELS}/reviewers`]: pr.reviewers.join(", ") } : {}),
          },
        },
      ),
    )
  }
  return out
}
