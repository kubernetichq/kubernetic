// GitHub on the hub, as `kubernetic-portal github` serves it: the acme
// organization's repositories and open pull requests are Repository and
// PullRequest objects of `github.portal.kubernetic.com` in the `github`
// namespace. The real ones are an aggregated API's, read from GitHub and
// stored nowhere; here they are objects like any other. Logins are the
// personas' usernames.

import type { K8sObject } from "../../types"
import { meta, type BuildCtx } from "../objects"
import { ago, DAY, HOUR, MIN, rng } from "../rand"
import { crd } from "./crds"
import { HUB_CLUSTER } from "../../idp"
import type { ClusterSeed } from "./fleet"

export const GITHUB_NS = "github"
const GROUP = "github.portal.kubernetic.com"
const API = `${GROUP}/v1alpha1`
const OWNER = "acme"

/** What the aggregated API's discovery says it serves. */
export const GITHUB_CRDS: K8sObject[] = [
  crd(GROUP, "v1alpha1", "Repository", "repositories", "Namespaced", {
    categories: ["github"],
    columns: [
      { name: "Visibility", type: "string", jsonPath: ".spec.visibility" },
      { name: "Language", type: "string", jsonPath: ".spec.language" },
      { name: "Open PRs", type: "integer", jsonPath: ".spec.openPullRequests" },
    ],
  }),
  crd(GROUP, "v1alpha1", "PullRequest", "pullrequests", "Namespaced", {
    categories: ["github"],
    columns: [
      { name: "Title", type: "string", jsonPath: ".spec.title" },
      { name: "Author", type: "string", jsonPath: ".spec.author" },
    ],
  }),
]

interface RepoSeed {
  name: string
  description: string
  language?: string
  visibility?: "public" | "private"
  topics?: string[]
  archived?: boolean
  ageMs: number
  pushedMs: number
  /** Pull requests it merges on a working day; none when it is archived. */
  mergedPerDay?: number
}

const REPOS: RepoSeed[] = [
  { name: "storefront", description: "The shop: web and API.", language: "TypeScript", topics: ["storefront"], ageMs: 900 * DAY, pushedMs: 40 * MIN, mergedPerDay: 6 },
  { name: "payments", description: "Payments API and ledger.", language: "Go", topics: ["payments"], ageMs: 820 * DAY, pushedMs: 3 * HOUR, mergedPerDay: 4 },
  { name: "search", description: "Product search and indexing.", language: "Go", topics: ["search"], ageMs: 610 * DAY, pushedMs: 2 * DAY, mergedPerDay: 1.5 },
  { name: "deploy", description: "What Argo CD and Flux deploy to every cluster.", language: "YAML", topics: ["gitops"], ageMs: 700 * DAY, pushedMs: 25 * MIN, mergedPerDay: 9 },
  { name: "platform-apis", description: "Crossplane XRDs and compositions behind the platform's APIs.", language: "YAML", topics: ["crossplane", "platform"], ageMs: 360 * DAY, pushedMs: 30 * HOUR, mergedPerDay: 1 },
  { name: "terraform-modules", description: "Modules from before Crossplane.", language: "HCL", archived: true, ageMs: 1200 * DAY, pushedMs: 400 * DAY },
  { name: "storefront-php", description: "The shop before the rewrite.", language: "PHP", archived: true, ageMs: 1500 * DAY, pushedMs: 800 * DAY },
  { name: "docs", description: "Engineering handbook.", language: "MDX", visibility: "public", ageMs: 500 * DAY, pushedMs: 6 * DAY, mergedPerDay: 0.5 },
]

interface PullSeed {
  repo: string
  number: number
  title: string
  author: string
  head: string
  draft?: boolean
  labels?: string[]
  assignees?: string[]
  reviewers?: string[]
  review?: "approved" | "changesRequested" | "reviewRequired"
  ageMs: number
}

const PULLS: PullSeed[] = [
  { repo: "payments", number: 412, title: "Retry ledger writes on serialization failures", author: "sam", head: "ledger-retries", labels: ["bug"], assignees: ["sam"], reviewers: ["alex", "jordan"], review: "reviewRequired", ageMs: 5 * HOUR },
  { repo: "payments", number: 409, title: "Move statements export to the new bucket", author: "sam", head: "statements-bucket", assignees: ["sam"], reviewers: ["alex"], review: "changesRequested", ageMs: 2 * DAY },
  { repo: "payments", number: 398, title: "Bump pgx to v5.8", author: "renovate[bot]", head: "renovate/pgx-5.x", labels: ["dependencies"], reviewers: ["sam"], review: "reviewRequired", ageMs: 6 * DAY },
  { repo: "storefront", number: 1287, title: "Canary: cache product pages at the edge", author: "morgan", head: "edge-cache", draft: true, assignees: ["morgan"], ageMs: 3 * DAY },
  { repo: "storefront", number: 1291, title: "Fix checkout total when a coupon expires mid-session", author: "morgan", head: "coupon-expiry", labels: ["bug"], assignees: ["morgan"], reviewers: ["sam"], review: "reviewRequired", ageMs: 26 * HOUR },
  { repo: "storefront", number: 1279, title: "Update dependency vite to v8", author: "renovate[bot]", head: "renovate/vite-8.x", labels: ["dependencies"], review: "approved", ageMs: 9 * DAY },
  { repo: "search", number: 233, title: "Snapshot before reindexing", author: "jordan", head: "snapshot-before-reindex", assignees: ["jordan"], reviewers: ["alex"], review: "reviewRequired", ageMs: 4 * DAY },
  { repo: "deploy", number: 2051, title: "payments: raise the staging quota", author: "sam", head: "payments-staging-quota", assignees: ["alex"], reviewers: ["alex"], review: "reviewRequired", ageMs: 90 * MIN },
  { repo: "deploy", number: 2048, title: "Roll prod-us node group to 1.34", author: "alex", head: "prod-us-1-34", assignees: ["alex"], reviewers: ["jordan"], review: "approved", ageMs: 2 * DAY },
  { repo: "deploy", number: 2039, title: "Kyverno: require resource requests in team namespaces", author: "alex", head: "require-requests", draft: true, assignees: ["alex"], ageMs: 11 * DAY },
  { repo: "platform-apis", number: 76, title: "Bucket: let teams pick an encryption key", author: "alex", head: "bucket-kms", assignees: ["alex"], reviewers: ["sam", "jordan"], review: "reviewRequired", ageMs: 30 * HOUR },
  { repo: "docs", number: 158, title: "Runbook: restoring a Postgres cluster from backup", author: "jordan", head: "pg-restore-runbook", labels: ["documentation"], assignees: ["jordan"], reviewers: ["sam"], review: "approved", ageMs: 7 * DAY },
]

/** A number in [0, 1) that is always the same for `seed` and `n`. */
function unit(seed: number, n: number): number {
  let t = ((seed ^ Math.imul(n, 0x9e3779b1)) + 0x6d2b79f5) | 0
  t = Math.imul(t ^ (t >>> 15), 1 | t)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/**
 * How many of a repository's pull requests were merged, or closed without
 * merging (one for every ten merged), after `from` and up to `to` (Unix
 * seconds): what `increase()` of the GitHub API server's
 * `kubernetic_portal_github_pull_requests_merged_total` and `_closed_total`
 * comes to. Made up, but the same at every load: a repository merges
 * `mergedPerDay` over the twelve working hours (UTC) of a weekday, and a
 * quarter as often in every other hour.
 */
export function githubClosedBetween(repo: string, how: "merged" | "closed", from: number, to: number): number {
  const perDay = (REPOS.find((r) => r.name === repo)?.mergedPerDay ?? 0) * (how === "merged" ? 1 : 0.1)
  if (!perDay || to <= from) return 0
  const seed = Math.floor(rng(`${repo}/${how}`).next() * 2 ** 32)
  let n = 0
  for (let hour = Math.floor(from / 3600); hour * 3600 < to; hour++) {
    const at = new Date(hour * 3_600_000)
    const day = at.getUTCDay()
    const working = day !== 0 && day !== 6 && at.getUTCHours() >= 7 && at.getUTCHours() < 19
    const expected = working ? perDay / 12 : perDay / 48
    const inHour = Math.floor(expected) + (unit(seed, hour * 8) < expected % 1 ? 1 : 0)
    for (let k = 0; k < inHour; k++) {
      const t = (hour + unit(seed, hour * 8 + k + 1)) * 3600
      if (t > from && t <= to) n++
    }
  }
  return n
}

const logins = (names: string[] | undefined) => (names ?? []).map((login) => ({ login }))

export function githubObjects(c: ClusterSeed, ctx: BuildCtx): K8sObject[] {
  if (c.name !== HUB_CLUSTER) return []
  const out: K8sObject[] = [
    {
      apiVersion: "v1",
      kind: "Namespace",
      metadata: meta(ctx, GITHUB_NS, undefined, 120 * DAY, { labels: { "kubernetes.io/metadata.name": GITHUB_NS, team: "platform" } }),
      spec: { finalizers: ["kubernetes"] },
      status: { phase: "Active" },
    },
  ]
  for (const repo of REPOS) {
    out.push({
      apiVersion: API,
      kind: "Repository",
      metadata: meta(ctx, repo.name, GITHUB_NS, repo.ageMs),
      spec: {
        owner: OWNER,
        name: repo.name,
        fullName: `${OWNER}/${repo.name}`,
        description: repo.description,
        url: `https://github.com/${OWNER}/${repo.name}`,
        visibility: repo.visibility ?? "private",
        archived: !!repo.archived,
        defaultBranch: "main",
        language: repo.language,
        topics: repo.topics,
        pushedAt: ago(repo.pushedMs),
        openPullRequests: PULLS.filter((p) => p.repo === repo.name).length,
      },
    })
  }
  for (const pr of PULLS) {
    out.push({
      apiVersion: API,
      kind: "PullRequest",
      metadata: meta(ctx, `${pr.repo}-${pr.number}`, GITHUB_NS, pr.ageMs, { labels: { [`${GROUP}/repository`]: pr.repo } }),
      spec: {
        owner: OWNER,
        repository: pr.repo,
        number: pr.number,
        title: pr.title,
        url: `https://github.com/${OWNER}/${pr.repo}/pull/${pr.number}`,
        state: "open",
        draft: !!pr.draft,
        author: pr.author,
        baseRef: "main",
        headRef: pr.head,
        labels: pr.labels,
        assignees: logins(pr.assignees),
        reviewers: logins(pr.reviewers),
        reviewDecision: pr.review,
        updatedAt: ago(pr.ageMs / 2),
      },
    })
  }
  return out
}
