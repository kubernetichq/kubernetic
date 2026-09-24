# Identity providers

**Status:** Google accepted and implemented (`auth.mode: oidc`,
`backend/internal/adapters/oidc/google.go`). The other IdPs are proposed: a
backlog, designed here so they fit when their turn comes.

## Goal

A shared deployment signs users in with the IdP their company already uses,
and reaches every cluster as that user, following the [access
model](access-model.md): the hub relays the user's token, each cluster
verifies it itself, and Kubernetes RBAC decides.

Two things have to hold for an IdP:

1. **The hub can sign users in with it.** The authorization code flow with
   PKCE, a client registered with the IdP, and an ID token to learn who
   signed in.
2. **Each cluster trusts a token the hub gets from it.** Either the API server
   trusts the IdP (`oidc` access mode), or an agent in the cluster verifies the
   token (`agent` access mode, not built yet).

## How sign-in works (all IdPs)

The backend is a backend-for-frontend. The browser only ever holds a random
session ID, in an HttpOnly, SameSite=Lax cookie; tokens stay on the server.

1. A page load without a session is redirected to `GET /api/auth/login`; an
   API call without one answers `401 Unauthenticated`, and the UI goes there
   itself. (A cluster's own `401 Unauthorized` is shown as an error instead,
   so a cluster that refuses the token can't cause a redirect loop.)
2. `login` stores a pending sign-in (state, nonce, PKCE verifier, where to
   return) under a random ID, sets it as a short-lived cookie scoped to
   `/api/auth`, and redirects to the IdP. The ID is the OAuth `state`.
3. `GET /api/auth/callback` requires that `state` equals the cookie (a
   sign-in begun in another browser is refused), redeems the code with the
   verifier, verifies the ID token (signature, audience, nonce), and applies
   the IdP's admission rule (Google: verified email, Workspace domain).
4. The session keeps the token source, which refreshes the access token as it
   expires. Every request runs as the session's caller; its cluster clients
   are kept per session and dropped when it ends (sign-out, `sessionMaxAge`,
   or a refresh the IdP refuses).

Settled trade-offs:

- **Sessions are in memory.** A restart signs everyone out, and the IDP runs
  one replica. See "Backlog" for a shared store.
- **Google asks for consent at every sign-in** (`prompt=consent`), since that
  is the only way to always get a refresh token. With sessions lasting
  `sessionMaxAge` (12h by default), that is one click a day.
- **Only the IdP decides who signs in; RBAC decides what they do.**
  `allowedDomains` keeps other accounts out of the UI altogether, but an
  account from an allowed domain with no RBAC sees nothing.

## Google (implemented)

- **Sign-in:** issuer `https://accounts.google.com`, scopes `openid email
  profile https://www.googleapis.com/auth/cloud-platform`. `allowedDomains`
  checks the ID token's `hd` claim; with one domain, `hd` is also passed to
  Google, which then offers only that domain's accounts.
- **Clusters (GKE):** the hub forwards the user's **access token**, as
  `gcloud`/`gke-gcloud-auth-plugin` do. GKE verifies it with Google and knows
  the user by email, so IAM (`roles/container.*`) and RBAC bindings to the
  email apply as they do for `kubectl`. Nothing is set up in the cluster.
- **Trade-off:** a `cloud-platform` token is good for every Google Cloud API
  the user can call, not only Kubernetes. A compromised hub holding live
  sessions could use them against GCP within those users' IAM rights, until
  they expire (an hour; refresh tokens live in the session). That is within
  the access model's rule (no identity is minted, only live tokens misused
  within their own permissions) but a wider blast radius than a token scoped
  to Kubernetes. To narrow it: GKE Identity Service, which accepts
  audience-bound ID tokens instead (see below).
- **OAuth client:** type "Web application", redirect URI
  `<publicURL>/api/auth/callback`. For a Workspace, the consent screen can be
  "Internal", which needs no verification for the `cloud-platform` scope.

## Other IdPs (backlog)

Each one adds a `provider` value and an adapter implementing
`app.IdentityProvider`. Most of Google's adapter is generic OIDC, so the first
step is to split a `genericOIDC` adapter out of it, configured by `issuer`,
extra `scopes`, and claim names for the username and groups.

| IdP | Sign-in | What the hub forwards | Cluster side |
|---|---|---|---|
| **Generic OIDC** (Keycloak, Authentik, Zitadel, Dex) | issuer discovery, `openid email profile groups` (+ `offline_access`) | the **ID token** | API server `--oidc-issuer-url`/`AuthenticationConfiguration` with the client ID as audience; RBAC on `oidc:` prefixed users and groups |
| **Okta** | generic OIDC, custom authorization server for a `groups` claim | ID token | as generic; on EKS an OIDC identity provider association; on GKE Identity Service or workforce identity federation |
| **Microsoft Entra ID** | generic OIDC on `login.microsoftonline.com/<tenant>/v2.0`; groups as object IDs (or app roles), overage claim over 200 groups | on AKS, an access token for the AKS server application (`6dae42f8-…`), scope `…/.default` | AKS with Entra integration: nothing to set up; RBAC or Azure RBAC on the user's object ID and groups |
| **GitHub** | no OIDC for users: through Dex (GitHub connector, orgs/teams as groups) | Dex's ID token | as generic OIDC, with Dex as the issuer |
| **AWS (EKS without an IdP)** | IAM Identity Center is not an OIDC provider for EKS tokens | none: use an OIDC IdP association, or the agent | EKS OIDC identity provider association |

What each one needs, in the order to build them:

1. **Generic OIDC**, forwarding the ID token. The hub must refresh ID tokens,
   which not every IdP returns on refresh (Google does not reliably):
   re-validate on refresh, and end the session when no fresh ID token comes
   back. The config names what to forward: `forward: idToken | accessToken`.
2. **Groups.** Group membership comes from the token's `groups` claim, mapped
   with a prefix (`oidc:`) as the API server maps it, so `Profile` and
   `AccessPolicy` subjects name the same groups RBAC sees. Google has no
   groups claim: Google Groups reach GKE through "Google Groups for RBAC"
   (`gke-security-groups@<domain>`), which needs no IDP support.
3. **Entra ID**, with its AKS audience: the only one that forwards an access
   token for a specific resource rather than the ID token.
4. **Several providers at once**, for fleets that mix GKE and on-prem
   clusters: a session holds one token per audience, and each `Cluster` names
   which it takes (`spec.access.audience`).

## GKE with a non-Google IdP

GKE doesn't trust other issuers by default. Two options, both per cluster:

- **GKE Identity Service** (`--enable-identity-service`, a `ClientConfig` with
  the issuer): the API server accepts that issuer's ID tokens.
- **Workforce identity federation**: users of the IdP get Google identities
  (`principal://iam.googleapis.com/locations/global/workforcePools/…`), and
  the hub would exchange the IdP token with Google's STS for a Google access
  token, then forward that. More setup, but IAM applies as for Google users.

Identity Service is the simpler one and matches generic OIDC; prefer it.

## Backlog outside IdPs

- **Shared session store**, for more than one replica and sessions that
  survive restarts: encrypted at rest (AES-GCM, key from Secret Manager), in
  a Kubernetes Secret per session or in Redis. Never in the browser.
- **`agent` access mode**, for clusters that can't trust the IdP
  ([access model](access-model.md)).
- **Cluster status in oidc mode** reaches other clusters anonymously (the
  controller has no credentials for them), so it sees their version at most;
  node and pod counts and `resourceTypes` come only from the hub. The agent,
  or a narrow ServiceAccount the cluster admin creates for the probe, would
  fill them in.
