# Access model

**Status:** Accepted (summarized in `CLAUDE.md`, "Access model").

## Goal

The IDP is deployed in-cluster, on a hub cluster, and talks to many clusters. It
must not hold admin credentials, or any credential that acts for users. If the
hub is compromised, the clusters it manages must not be compromised with it.

## Rule

**The hub never asserts identity.** It passes along the user's token, signed by
the identity provider (IdP), and nothing else. Whatever acts on that token
verifies the signature itself, inside the target cluster. A compromised hub can
then only misuse the tokens of users logged in at that moment, only within their
permissions, and only until those tokens expire. It can never mint an admin.

Kubernetes RBAC is the only enforcer. The IDP never decides by itself whether a
user may do something.

## Options considered

| Option | How it works | Verdict |
|---|---|---|
| OIDC pass-through | The cluster's API server trusts the IdP; the hub forwards the user's token as the bearer | **Default** |
| Token-verifying agent | An in-cluster agent dials out to the hub, verifies the token, then impersonates the user from the token's claims | **For clusters that can't use OIDC** |
| Pinniped Concierge | Exchanges the IdP token for a short-lived client credential on each cluster, with no API server changes | Acceptable alternative to the agent |
| Hub-held impersonation (Rancher, Lens Spaces) | The hub or an agent it trusts sends `Impersonate-*` headers for a user the hub has authenticated | **Rejected** |
| Admin ServiceAccount on the hub | The hub acts with its own credentials and filters results per user | **Rejected** |

### Why hub-held impersonation is rejected

- The hub is the only thing vouching for the user, so a compromised hub can act
  as anyone on every connected cluster.
- Limiting the `impersonate` verb doesn't solve it. Impersonating a group also
  means impersonating a user, and usernames can't be enumerated in advance.
  Allowing any user lets the hub impersonate built-in users such as
  `system:kube-controller-manager` and inherit their bindings.
- Upstream "constrained impersonation" (KEP-5284) may improve this. Check its
  maturity before relying on it.

## Per-cluster access modes

`Cluster.spec.access.mode` selects one of:

1. **`oidc`.** The API server trusts the IdP, through `--oidc-*` flags or
   `AuthenticationConfiguration`, which allows several issuers. On managed
   clusters: EKS OIDC identity provider associations, AKS Entra ID, or GKE
   workforce identity federation or Identity Service. The hub forwards the
   user's token as is. Nothing is installed in the cluster.
2. **`agent`.** For clusters that can't trust the IdP, or that the hub can't
   reach. A small agent:
   - dials **out** to the hub, so the cluster needs no inbound network access;
   - verifies each forwarded token's signature against the IdP and does not
     trust the hub;
   - impersonates only the user and groups taken from the token's claims,
     prefixed (e.g. `oidc:`);
   - has an `impersonate` rule limited by `resourceNames` to the mapped groups.

   An agent can do at most what the most powerful mapped group in its own
   cluster can do, and only for requests carrying a valid token.

## IDP-owned identity

User requests never fall back to a ServiceAccount. The only identity the IDP
owns is a narrow ServiceAccount for its own controllers (cluster health, the
RBAC controller for `AccessPolicy`, license enforcement), limited to
`portal.kubernetic.io` resources on the hub.

One exception, and only where a deployment asks for it: with
`auth.oidc.sessionStore` set, that ServiceAccount also gets and updates one
Secret, by name, in the portal's own namespace, where sessions are kept
through a restart. It reads no other Secret, and what that one holds opens
only with a signed-in browser's cookie (see [Identity
providers](identity-providers.md#sessions-kept-through-a-restart)).

## Consequences

- **`AccessPolicy` grants nothing at request time.** A controller renders its
  `rules` into `Role`/`RoleBinding`s on each cluster. `ui.pages` and
  `ui.studio` only control the IDP's own screens. The UI shows or hides actions
  based on `SelfSubjectAccessReview`/`SelfSubjectRulesReview` calls made as the
  user, so the IDP and `kubectl` always agree.
- **The IDP's own CRs are read as the user too.** Editing in Studio is plain
  RBAC on `portal.kubernetic.io`. The built-ins the IDP ships with are served
  from the binary only where the hub answers 404 (nothing there, or the type
  isn't installed); a 403 stands. See [Built-ins](built-ins.md).
- **No AccessPolicies means nothing hidden, not nothing granted.** Until the
  hub has any AccessPolicy (before an install), the UI hides no page, action
  or Profile, and RBAC answers every request as it always does. Once one
  exists, users no policy names see nothing, as before.
- **No shared informer cache.** Filtering one cache per user would make the hub
  the authority again. Each user gets their own list/watch calls on each
  cluster, so fan-out load grows with the number of active users. Size the
  fan-out for that.
- **Tokens stay on the server.** ID and refresh tokens live in an encrypted
  server-side session (the backend acts as a backend-for-frontend), never in
  browser JS. Refresh tokens server-side and keep ID token lifetimes short.
  Kept outside the process (opt-in), a session is sealed with a key the
  server alone doesn't have: half of it is the browser's cookie.
- **Local mode costs nothing extra.** Run on a laptop, the same binary uses the
  user's kubeconfig, so the same model applies with the credentials coming from
  the kubeconfig.

## Prior art

These tools use pass-through: Headlamp (closest match), Kubernetes Dashboard,
Kubeapps (with `pinniped-proxy`; likely no longer maintained), the Backstage
Kubernetes plugin (`oidc`/`google` auth providers) and Skooner. Rancher and Lens
Spaces use hub-held impersonation. Argo CD uses its own credentials. Lens
desktop uses the local kubeconfig.
