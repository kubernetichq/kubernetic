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
`portal.kubernetic.com` resources on the hub.

One exception, and only where a deployment asks for it: with
`auth.oidc.sessionStore` set, that ServiceAccount also gets and updates one
Secret, by name, in the portal's own namespace, where sessions are kept
through a restart. It reads no other Secret, and what that one holds opens
only with a signed-in browser's cookie (see [Identity
providers](identity-providers.md#sessions-kept-through-a-restart)).

The Helm chart installs the portal's CRDs and starting AccessPolicies with a
Job, as a ServiceAccount of its own rather than the portal's. It may write
those CRDs, by name, and AccessPolicies (which grant nothing by themselves),
and remove copies of built-ins; it is deleted with its rights once the Job
succeeds, at each install and upgrade. `install.enabled: false` leaves it
out, for an admin to run `kubernetic install` as themselves.

## Consequences

- **`AccessPolicy` grants nothing at request time.** A controller renders its
  `rules` into `Role`/`RoleBinding`s on each cluster. `ui.pages` and
  `ui.studio` only control the IDP's own screens. The UI shows or hides actions
  based on `SelfSubjectAccessReview`/`SelfSubjectRulesReview` calls made as the
  user, so the IDP and `kubectl` always agree.
- **The IDP's own CRs are read as the user too.** Editing in Studio is plain
  RBAC on `portal.kubernetic.com`. The built-ins the IDP ships with are served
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
  the kubeconfig. See [Run locally](#run-locally) for who may reach it.

## Run locally

Run locally (`auth.mode: kubeconfig`, the CLI's `serve` or the desktop app),
the server acts with its user's kubeconfig credentials on every cluster, so
whoever reaches it is them. Two locks keep it to their browser, and the
desktop app adds a third:

1. **Loopback.** Config validation pins `server.address` to a loopback
   address: no other machine reaches it.
2. **Host and Origin** (`localOnly`). A `Host` that isn't loopback (DNS
   rebinding) or an `Origin` that isn't the `Host` (another site's page
   calling localhost; browsers send it on every cross-origin call that isn't
   a simple GET, every POST and every WebSocket) is a 403.
3. **A token per run** (`localToken`), in the desktop app, and from the CLI
   with `serve --token` (opt-in, to try it). The first two leave out nothing that
   isn't a browser: any process on the machine, another OS user's or a
   container sharing the host's network, could call the API with no
   `Origin`. A process of the same user gains nothing (it reads the
   kubeconfig already); one that can't read the kubeconfig would act as its
   owner on every cluster. So the server makes 260 random bits when it
   starts and opens with a link carrying them (`/?token=`), which the desktop
   app loads in its window (`serve --token` prints it), handing the token over in
   memory, never in a flag or the environment. The browser that follows it
   trades it for a cookie, `HttpOnly` and `SameSite=Strict`, named after the
   port (cookies ignore ports), and loads the page again without it. Every
   request, WebSockets included, must carry that cookie; one without it is a
   401, and a page says to open the portal from its link. A new run has a
   new token, so a restart asks for the link again.

The CLI leaves the token out by default: run in a terminal, it is a
developer's tool on their own machine, and a link to follow at every restart
costs more there than the gap it closes. A packaged app is installed on
machines nobody has looked at, so it always has it.

The desktop app serves on a fixed port (`127.0.0.1:18080`) because the UI
remembers per origin; if something holds it, the app serves on a free one and
never talks to what is there.

## Prior art

These tools use pass-through: Headlamp (closest match), Kubernetes Dashboard,
Kubeapps (with `pinniped-proxy`; likely no longer maintained), the Backstage
Kubernetes plugin (`oidc`/`google` auth providers) and Skooner. Rancher and Lens
Spaces use hub-held impersonation. Argo CD uses its own credentials. Lens
desktop uses the local kubeconfig.
