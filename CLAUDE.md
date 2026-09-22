# kubernetic-idp

Kubernetes-native IDP ("Retool for infrastructure"). Currently UI-only: `ui/`
runs against an in-memory fake backend and ships as Storybook. The Go backend
will live in a sibling folder and embed the built UI.

- **Everything is a Kubernetes resource.** The IDP's own screens, list views,
  actions, forms and permissions are CRs in `idp.kubernetic.io/v1alpha1`
  (`Page`, `ResourceView`, `ResourceForm`, `AccessPolicy`, `Profile`, `Cluster`, `Theme`) on the hub
  cluster. Do not hard-code per-resource-type UI; extend the CRDs instead.
- The sidebar is a `Profile` (sections of Pages) assigned by IdP group subjects,
  or the `default: true` one for everyone else; Pages carry no navigation;
  it arranges, never grants. See `docs/design/navigation-profiles.md`.
- IDP objects the IDP's own management depends on (the Studio, Access and
  Profiles pages, the page and profile forms) carry
  `idp.kubernetic.io/built-in: "true"`. An admission policy makes them
  immutable so no edit can lock admins out. Label new ones only for that reason.
- The only coded screens are generic (page renderer, any-type list/detail, form
  runner, cluster explorer, Studio). New screens are Page CRs in
  `ui/src/api/fake/seed/idp/pages.yaml`.
- IDP CRD types live in `ui/src/api/idp.ts`; keep them and the seed YAML in step.
- `ui/src/api/client.ts` is the backend seam; the fake in `ui/src/api/fake/`
  must keep behaving like the real API (fan-out, 403/404/409/422/503, controllers).
- Stories run against the fake backend. Use `parameters.persona`,
  `parameters.fakeBackend`, `parameters.route`/`routePath`.
- `pnpm typecheck` and `pnpm build-storybook` must pass.

Design decisions (access, licensing, product) live in `docs/design/`. Read the
relevant doc before changing auth, `Cluster`/`AccessPolicy` semantics, or `ee/`.

## Access model

Full rationale: `docs/design/access-model.md`.

The backend holds **no credentials that act for users**. Kubernetes RBAC is the
only enforcer; the IDP never decides on its own whether a user may do something.

- **The hub never asserts identity.** It relays the user's IdP-signed token and
  nothing else. Whatever acts on that token verifies it itself, in the target
  cluster, so a compromised hub can only misuse live tokens within their own
  permissions, never mint an admin.
- **Per-cluster access, in order of preference:**
  1. `oidc`: the API server trusts the IdP; the hub forwards the user's token
     as the bearer. Nothing is installed in the cluster.
  2. `agent`: for clusters that can't trust the IdP or can't be reached. A small
     in-cluster agent dials out to the hub, verifies the token's signature
     against the IdP, and impersonates only the user and groups from its claims
     (prefixed, e.g. `oidc:`). Its `impersonate` rule is limited by
     `resourceNames` to the mapped groups.
- **Never** give the hub impersonation rights or an admin ServiceAccount (the
  Rancher model). Hub compromise must not mean every cluster is compromised.
- User requests never fall back to a ServiceAccount. The only IDP-owned identity
  is a narrow ServiceAccount for the IDP's own controllers, limited to
  `idp.kubernetic.io` resources on the hub.
- `AccessPolicy` grants nothing at request time: a controller renders its
  `rules` into `Role`/`RoleBinding`s on each cluster. `ui.pages`/`ui.studio`
  only gate the IDP's own screens. The UI shows or hides actions based on
  `SelfSubjectAccessReview`/`SelfSubjectRulesReview` made as the user.
- No shared informer cache filtered per user: list/watch calls run as each user.
  Size the multi-cluster fan-out for that.
- Tokens (ID and refresh) live in an encrypted server-side session, never in
  browser JS.
