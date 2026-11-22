# Licensing

**Status:** Accepted.

## Model: open core, as GitLab does it

Kubernetic is open core in one public repo, one binary, with a license key
that unlocks the paid features: GitLab's model. It earns from the Premium tier
of the Portal edition, sold per organization by clusters, and led by the AI
assistant on the hub (below). Nothing is hosted.

The product is always "Kubernetic". It comes in two editions, named apart from
it: the **Desktop edition** (the app, run locally) and the **Portal edition**
(any installation on a cluster: the hub). The Portal edition has two tiers,
Free and Premium; the Desktop edition is free. "Portal" names an edition, never
the product.

Of the models compared (Superlogical's Ghostty and Rex, Upbound's Crossplane,
Akuity's Argo CD, Traefik, Grafana and GitLab), GitLab is the only one whose
paid code is readable, in the same repo, and in the same binary. Kubernetic
needs all three:

- **Readable paid code.** The agent runs in customers' clusters and
  impersonates users. That's the code a security team most wants to read.
- **One repo.** For a solo developer, split repos mean syncing modules, two CI
  pipelines and version drift. GitLab merged its two repos in 2019 for this.
- **One binary, free without a key.** Upgrading is pasting a key: no new image,
  nothing for Flux or Helm to change, and a trial key turns everything on in
  the install people already run.
- **Self-hosted.** Customers won't send their cluster traffic and users'
  tokens through a vendor. Hosting is not part of this model.

Where it differs from GitLab: prices by clusters, not users (below); the core
is Apache-2.0, not MIT; and the license is verified offline.

## Code layout: one public repo, two licenses

The code lives in one public repo, with the paid features in an `ee/` folder
under a different license (the GitLab, PostHog and Cal.com model).

- `LICENSE` at the root is Apache-2.0. `ee/LICENSE` is source-available: the
  code is readable, free for development and evaluation, and free in production
  up to the free allowance below. Beyond it, production needs a license key.
- Paid code lives in `ee/` for Go and `ui/src/ee/` for the UI.
- **Imports go one way only.** Core never imports `ee`. Paid packages register
  themselves at startup through ports (the hexagonal architecture provides the
  seam), so the core holds the hooks, never paid logic. A lint rule (e.g.
  `depguard`) enforces this.
- **The UI takes the paid file when there is one.** A Vite alias resolves
  `ee_else_ce/...` to `ui/src/ee/...` when that file exists, else to the core's
  (GitLab's `ee_else_ce`). The open build points the alias at the core only, so
  its bundle has no `ee` code.
- One image ships, and the license key unlocks the paid features. Without a key
  it is the free edition, whatever is in `ee/`.
- **An open-only build stays buildable and tested.** A build tag (`-tags oss`)
  produces a binary with no `ee` code at all, for whoever needs pure open
  source. CI builds and tests it on every PR (GitLab's "as if FOSS" jobs), so
  it never breaks unnoticed. It is not published.

**Why not split repos (Teleport, Grafana Enterprise, Traefik Hub):** the paid
code would be closed or hard to read, and the agent is the code security teams
ask to read. For a solo developer, split repos also mean syncing modules, two CI
pipelines and version drift.

**Why not FSL for the whole repo (Sentry):** it's simpler, but it isn't
OSI-approved open source. Some companies' policies forbid source-available
software, and the CNCF landscape won't list it as open source. Apache for the
core helps get through security review.

**Contributor agreement: a CLA.** Every contributor signs
[`CLA.md`](../../CLA.md) (adapted from Apache's ICLA): they keep the
copyright and license it to Harbur under any terms, open source,
source-available or proprietary. CLA Assistant Lite
(`.github/workflows/cla.yml`) asks on each pull request and records the
signature, a comment, on the `cla-signatures` branch. One agreement covers
individuals and those who contribute for their employer, who say they may.

### What is free and what is paid

The line is what an organization needs to run the hub for its people: its own
identity provider and groups, access rendered into RBAC, audit. Those need a
key on one cluster as on fifty. **The features are the wall; the number of
clusters sets the price.** Cluster count alone follows value loosely: an
organization with three large clusters and hundreds of developers is a
customer too, and dev, staging and prod is the shape of most of them. Paid
never means a limit on what one person runs.

| Free (Apache-2.0, or `ee/` without a key) | Paid (`ee/`, license key) |
|---|---|
| Desktop app and local mode, any number of clusters (every kubeconfig context) | `agent` access mode (private or unreachable clusters) |
| A self-hosted hub (cluster mode, `auth.mode: oidc`) | RBAC controller for `AccessPolicy` across clusters |
| Multi-cluster in cluster mode, up to 2 clusters (the hub and one more) | Multi-cluster in cluster mode, 3 clusters and more |
| Page, view and form engine, Studio, Profiles, Themes, built-ins | Audit log, other IdPs and groups, support |
| Cluster status controller, the portal's own metrics | GitHub aggregated API (`kubernetic github`) and its metrics |
| AI in local mode: the MCP server over stdio, the in-app assistant with the user's own key, an object's source in git ([MCP](mcp.md)) | **The AI assistant on the hub** ([below](#the-ai-assistant)): chat over the organization's Pages, Views and Forms, plans each user approves, pull requests to GitOps repos as the user, an org-wide model provider, policy by group, cluster and namespace, audit; and the hub's MCP endpoint |

- **The free allowance is 2 clusters in cluster mode**: the hub and one more,
  enough to see the portal work across clusters before buying, not enough to
  run dev, staging and prod without a key. It is a term of `ee/LICENSE`, and
  the check lives in `ee/`, never in the Apache core: a limit in Apache code is
  removed by the first fork.
- **Reaching another cluster from the hub is `ee/` code.** The core hub talks to
  its own API server only. A `Cluster` with a `spec.server` other than the hub's
  goes through `ee/`, which applies the allowance or the license. Today that
  code is in core, and it moves before the first public release: what ships
  under Apache stays Apache.
- **Nobody hits the limit by surprise.** The docs, the pricing page and the hub
  itself state it, and the hub shows the count ("1 of 2 free clusters") before
  it is reached.
- **Local mode stays complete and unlimited.** It runs as one person with their
  own kubeconfig, it is the desktop app that replaces Kubernetic 4.x, and it is
  how people find the hub. Nothing in it is licensed.
- **Every paid feature needs a key's `features`, whatever the cluster count**:
  the agent, the RBAC controller, audit, other IdPs and groups, the GitHub API
  and the AI assistant on the hub. None is in the free allowance, so a hub of one
  cluster that signs in with Okta or Entra ID, or keeps an audit log, is
  Premium.
- **Features are never negotiated.** There is no custom build and no feature
  only large customers get: one `ee/` is one product to maintain.

### The AI assistant

Premium leads with the AI assistant on the hub: the organization's main way
into the portal. Users ask, and the assistant answers and acts through the
Pages, Views and Forms the platform team wrote, as each user, every change a
plan the user approves; where Flux or Argo CD manage an object, the change is
a pull request ([MCP](mcp.md#gitops-pull-requests)). The pricing page says it
in one line: "The portal is open source; the assistant that runs your
infrastructure through it is Premium."

The assistant is one paid feature among the others above, which stay paid
whether an organization turns AI on or not.

- **What is paid is control by the organization, not the transport.** Local
  mode's MCP server, with the hub in `store.hubs`, gives each user the
  organization's Pages, Views and Forms as tools, as themselves. What only the
  hub gives is what a user can't turn off for themselves: one sign-in through
  the organization's IdP, policy by group, cluster and namespace, an audit of
  every tool call, approved plan and pull request, clusters reached through
  the agent, and the organization's model provider.
- **AI in local mode stays free and whole**: `kubernetic mcp` over stdio, the
  in-app assistant with the user's own key, and the hub's objects read
  through `store.hubs`. Local mode is never narrowed to protect the hub.
- **Building the vocabulary is free**: Studio, Pages, Views, Forms and their
  `description`s are the core.
- **The model is the customer's**: an org-wide provider configured on the
  hub, with the organization's own key or endpoint. Kubernetic resells no
  tokens.
- **Naming:** "the assistant" (or "the AI assistant"), never "the agent",
  which names the in-cluster access mode.

### The desktop app

The desktop app is open source (Apache-2.0) and free for everyone, companies of
any size included. It is not a tier, has no price and carries no
commercial-use terms. Revenue comes from the Portal edition's Premium tier.
Existing 4.x licenses are honored.

The app runs local mode and nothing else: its build (`-tags desktop`) has no
`serve`, `install` or `github` command, so downloading it is never a way to
run the Portal edition. The image and the CLI are.

## Pricing and tiers

Two tiers of the Portal edition, one binary: Free, and Premium at a published
price. A fleet of more than 25 clusters buys Premium by **volume licensing**: a
quote and a contract, not a third tier. It unlocks the same features with the
same kind of key; what changes is the price per cluster, support and contract
terms.

| | Free | Premium | Premium, volume licensing |
|---|---|---|---|
| Who it's for | Individuals, small teams, evaluation | Platform teams running the hub for an organization | Large fleets, regulated or procurement-heavy buyers |
| Clusters in cluster mode | Up to 2 | Up to 25 | More than 25 |
| Price | €0 | €6,000/year for up to 5 clusters, then €1,000 per extra cluster per year | By quote |
| Features | Everything in the Free column above | Free + every `ee/` feature | Same as Premium |
| Support | Community (GitHub issues) | Email, next business day | SLA, named contact, onboarding |
| How to buy | Nothing to buy | Self-serve: pay online, or by invoice and PO as for the 4.x desktop today; paid up front, the key comes on payment | Sales conversation, custom contract; key issued first, invoice payable in 30 days |

**How price scales:**

- Per organization, by the number of clusters connected to the hub; never by
  users. Users can't be metered on a self-hosted install, and per-user pricing
  makes teams ration seats.
- 5 clusters cost €6,000/year, 10 cost €11,000, 25 cost €26,000; above that, by
  quote.
- The base fee is the price of the features, owed from the first cluster: an
  organization on one or two clusters that needs its IdP, RBAC rendering or
  audit pays it.
- A Premium license counts all clusters, including the first 2.
- A cluster counts when it is registered with the hub; dev and staging count.
  One that lives under 24 hours (registered and deleted within a day) doesn't
  count at renewal.

**Published on the pricing page:** two columns, Free and Premium, with the
2-cluster free limit and each tier's features; Premium's price (base fee,
per-cluster rate, and a calculator up to 25 clusters); what counts as a
cluster, the grace rules, and that the license is checked offline. Volume
licensing is no column, so nobody looks for what Premium lacks: it is a band
under Premium, headed "More than 25 clusters?", one line ("Same features as
Premium, with volume pricing, an SLA and custom terms.") and a "Contact us"
button, without a number.

**By quote, not published:** the price above 25 clusters, and what a contract
adds to it: an SLA, a named contact, onboarding, payment on invoice, security
questionnaires, license wording for air-gapped sites. The terms of a quote are
kept out of this repo.

**A second paid tier is left open.** If features for compliance (audit export,
compliance reports) come to justify one, it gets a name then, with a difference in
features behind it. Until then no tier is named for a difference in contract.

## License format: offline, signed

Licenses are verified offline. No online validation.

- Many enterprise clusters have restricted or no outbound internet. "Must reach
  the vendor's license server" gets flagged in security review.
- Online validation would make the vendor's server part of the customer's
  uptime.
- Revocation isn't possible offline. Expiry covers it: a license that isn't
  renewed lapses by itself.

Licenses are issued by a license server that handles accounts, checkout,
invoices, trials and emails. A self-serve key is issued on payment; a
custom-terms key is issued when the contract is signed.

- **A dedicated key pair, with a key ID** for rotation. The public keys are
  embedded in the binary. Keys used for other products must not unlock this
  one.
- **Sign the raw payload bytes and send them unchanged:**
  `base64url(payload).base64url(signature)`, using Ed25519. Never sign
  re-serialized JSON, which breaks if field order or `omitempty` behavior
  changes.
- **Claims:**

  ```json
  {
    "product": "kubernetic-portal",
    "licenseId": "lic_...",
    "customer": "acme",
    "features": ["agent", "rbac-sync", "audit", "assistant"],
    "limits": { "clusters": 10 },
    "issuedAt": "2026-09-21T00:00:00Z",
    "notBefore": "2026-09-21T00:00:00Z",
    "expiresAt": "2027-09-21T00:00:00Z"
  }
  ```

  - No `tier`: there is one paid tier, and the contract (self-serve or volume
    licensing) is not the key's business.
  - `features`, not features inferred from a tier, so add-ons and
    design-partner grants don't need new license types.
  - `limits.clusters`, not seats. The hub counts its own `Cluster` objects, so
    the limit is enforceable offline. Users can't be metered on a self-hosted
    install.
  - No binding to a machine or cluster. Pods move and customers restore from
    backups. Binding to the customer organization is enough.

## Runtime behavior

- **Delivery:** the license lives in a Kubernetes Secret, which the customer can
  populate from their own secret store. Not a ConfigMap.
- **At startup:** a malformed license, a bad signature or the wrong product is
  an operator mistake, so startup fails loudly. A missing license means the free
  version runs normally: the free allowance of 2 clusters, no paid features.
- **The count is always visible.** The hub shows how many clusters are
  registered against the limit ("1 of 2 free clusters", "9 of 10 clusters"),
  before it is reached.
- **Over the cap, a warning first.** A licensed hub may go over its
  `limits.clusters` by up to 10% (rounded up, so at least one cluster) for up
  to 30 days. The UI warns throughout, and the difference is settled at
  renewal. Past either bound, new clusters are not `Licensed`. The free
  allowance has no such margin: there is nothing to settle.
- **Expiry:**
  - The UI warns for 30 days before expiry.
  - A grace period follows expiry.
  - After that, changes to paid features are refused: registering new clusters
    and editing the RBAC controller's settings. The hub's assistant answers
    no new conversations; the portal's screens work as before.
  - **The access path is never cut off.** Registered clusters and connected
    agents keep working. A lapsed license, or a hub over its cap, must not cause
    an outage in a customer's production cluster.
- **Only the hub checks the license.** Agents don't carry one.
- **Renewal:** if outbound access is allowed, the hub can optionally fetch the
  renewed license by itself. Otherwise the customer pastes it in.

## Enforcing limits with the `Cluster` controller

### Registered, not connected

Connections drop on pod restarts, network blips and hub upgrades, so they can't
decide who gets cut off. Registration is permanent and stored in the `Cluster`
object.

1. **Registration (needs a license, happens once).** An admin creates a
   `Cluster` with `access.mode: agent`, and the hub issues a one-time bootstrap
   token. The agent presents it once. The hub gives the agent a long-lived
   credential, which the agent stores in a Secret in its cluster, and records
   the registration in `Cluster.status`.
2. **Reconnection (always allowed).** Any agent presenting a credential the hub
   issued is accepted, whatever the license state.

`oidc` clusters have no agent. They count toward the limit once they are
accepted by the controller. The hub's own `Cluster` counts too.

Without a license the limit is the free allowance: 2 clusters, so
`oidc` clusters only (the agent is a paid feature). A license's
`limits.clusters` replaces it, and counts every cluster, the first 2 included.

### A status controller, not an admission webhook

Unlicensed `Cluster` objects are **accepted and marked**, not rejected at
creation.

- Rejecting an object in admission fails the customer's whole Flux or Argo sync,
  so a lapsed license would stop unrelated changes from deploying.
- A webhook set to `Fail` blocks all `Cluster` writes while the hub is down; set
  to `Ignore`, the check is skipped. It also needs its own TLS certificates.
- A rejected object doesn't come back after a renewal. A marked object is picked
  up by the controller as soon as the new license arrives.
- `ValidatingAdmissionPolicy` (CEL) can't verify signatures or count registered
  clusters.

The controller runs inside the hub binary (controller-runtime with leader
election) under the IDP's narrow ServiceAccount. It is not a separate operator.

```yaml
status:
  conditions:
    - type: Licensed        # fits the license's features and cluster limit
      status: "False"
      reason: ClusterLimitExceeded
      message: "License allows 10 clusters (11 with the margin); 11 are registered."
    - type: Registered      # an agent has registered, or the oidc cluster was accepted
    - type: Ready           # reachable and healthy
  agent:
    clusterUID: 9f1c...     # UID of the cluster's kube-system namespace
    registeredAt: "2026-09-21T10:00:00Z"
    licenseId: lic_...      # the license that allowed the registration
    connected: true
    agentVersion: v0.4.0
```

Rules:

- **Once registered, always licensed.** A `Registered` cluster stays `Licensed`
  after expiry or after a renewal lowers the limit. Only new clusters are
  checked. A lapsed license counts new clusters against the free allowance.
- **The margin is checked at registration.** A new cluster is `Licensed` while
  the count, with it, stays within `limits.clusters` plus the margin and the
  hub has been over its cap for less than 30 days. The controller records when
  the hub first went over (on the license Secret's status annotation), and
  clears it once the count is back under the cap.
- **Oldest first.** If more clusters exist than the license allows,
  `creationTimestamp` decides which ones get in. The result is predictable and
  doesn't change between reconciles.
- **Re-check on license changes.** The controller watches the license Secret,
  so a renewal or upgrade lets waiting clusters in with no action from the
  customer.
- **The registration endpoint enforces the limit.** It only issues an agent
  credential when `Licensed=True`, and the API only fans out to `Licensed`
  clusters.
- **Identify the cluster, not the agent install.** `clusterUID` is the UID of
  the `kube-system` namespace, which is stable for the cluster's lifetime.
  Reinstalling the agent, or losing its Secret, re-registers against the same
  `Cluster` without using a new slot, even after expiry.
- **Deleting a `Cluster` frees a slot.** One deleted within 24 hours of
  registering doesn't count at renewal, but takes a slot while it exists.
- **No tamper-proofing.** An admin could hand-edit `Cluster.status`, just as
  they could remove the license check from the code. Both breach the license
  terms. `licenseId` helps spot it in a support conversation.

### Where validation lives

| Check | Where |
|---|---|
| The object's shape (`access.mode`, the `server` URL) | CRD OpenAPI schema and CEL rules. No webhook |
| License features and limits | `Cluster` controller, as the `Licensed` condition |
| Early feedback when adding a cluster in the UI | Backend pre-check returning 422 before forwarding. For the user's convenience only, not enforcement |
