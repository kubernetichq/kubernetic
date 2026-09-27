# Licensing

**Status:** Proposed.

## Code layout: one public repo, two licenses

The code lives in one public repo, with the paid features in an `ee/` folder
under a different license (the GitLab, PostHog and Cal.com model).

- `LICENSE` at the root is Apache-2.0. `ee/LICENSE` is proprietary: the code is
  readable, free for development and evaluation, and needs a license key in
  production.
- Paid code lives in `ee/` for Go and `ui/src/ee/` for the UI.
- **Imports go one way only.** Core never imports `ee`. Paid packages register
  themselves at startup through ports (the hexagonal architecture provides the
  seam). A lint rule (e.g. `depguard`) enforces this.
- One image ships, and the license key unlocks the paid features. Optionally, a
  build tag (`-tags oss`) produces a build with no `ee` code at all.

**Why not split repos (Teleport, Grafana Enterprise):** the paid parts include
the agent, which runs inside customers' clusters with impersonation rights.
That's the code a security team most wants to read. For a solo developer, split
repos also mean syncing modules, two CI pipelines and version drift.

**Why not FSL for the whole repo (Sentry):** it's simpler, but it isn't
OSI-approved open source. Some companies' policies forbid source-available
software, and the CNCF landscape won't list it as open source. Apache for the
core helps get through security review.

**Open decision: contributor agreement.** Accepting outside contributions
without a CLA gives up the option to change the core's license later. DCO
sign-offs alone don't preserve it.

### What is free and what is paid

| Free (Apache-2.0) | Paid (`ee/`) |
|---|---|
| Page, view and form engine, Studio | `agent` access mode (private or unreachable clusters) |
| `oidc` access mode | RBAC controller for `AccessPolicy` across clusters |
| Local mode | Audit log |
| Up to N clusters | More clusters, support |

The free version is complete for one team. The paid version adds what an
organization needs once it depends on the tool.

## License format: offline, signed

Licenses are verified offline. No online validation.

- Many enterprise clusters have restricted or no outbound internet. "Must reach
  the vendor's license server" gets flagged in security review.
- Online validation would make the vendor's server part of the customer's
  uptime.
- Revocation isn't possible offline. Expiry covers it: a license that isn't
  renewed lapses by itself.

Licenses are issued by a license server that handles accounts, checkout,
trials and emails.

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
    "tier": "team",
    "features": ["agent", "rbac-sync", "audit"],
    "limits": { "clusters": 10 },
    "issuedAt": "2026-09-21T00:00:00Z",
    "notBefore": "2026-09-21T00:00:00Z",
    "expiresAt": "2027-09-21T00:00:00Z"
  }
  ```

  - `features`, not features inferred from the tier, so add-ons and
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
  version runs normally.
- **Expiry:**
  - The UI warns for 30 days before expiry.
  - A grace period follows expiry.
  - After that, changes to paid features are refused: registering new clusters
    and editing the RBAC controller's settings.
  - **The access path is never cut off.** Registered clusters and connected
    agents keep working. A lapsed license must not cause an outage in a
    customer's production cluster.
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
accepted by the controller.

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
      message: "License allows 10 clusters; 10 are registered."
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
  checked.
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
- **Deleting a `Cluster` frees a slot.**
- **No tamper-proofing.** An admin could hand-edit `Cluster.status`, just as
  they could remove the license check from the code. Both breach the license
  terms. `licenseId` helps spot it in a support conversation.

### Where validation lives

| Check | Where |
|---|---|
| The object's shape (`access.mode`, the `server` URL) | CRD OpenAPI schema and CEL rules. No webhook |
| License features and limits | `Cluster` controller, as the `Licensed` condition |
| Early feedback when adding a cluster in the UI | Backend pre-check returning 422 before forwarding. For the user's convenience only, not enforcement |
