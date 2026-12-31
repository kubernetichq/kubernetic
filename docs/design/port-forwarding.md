# Port forwarding

**Status:** Local mode accepted and built. Cluster mode proposed, not built.

`kubectl port-forward` opens a port on the user's machine and tunnels each
connection through the API server's `pods/portforward` to a port of a pod.
The portal offers the same from an object's actions ("Port forward"). Where
that port can live depends on where the portal runs.

## Local mode (`auth.mode: kubeconfig`): built

The portal runs on the user's machine, with their credentials, so it does
exactly what kubectl does.

- `POST /api/portforwards` (list: `GET`; stop: `DELETE /api/portforwards/{id}`)
  listens on `127.0.0.1` only and forwards with client-go's port forwarder
  (WebSockets, or SPDY for API servers before 1.30), as the user. It checks
  `create` on `pods/portforward` first, as exec checks `pods/exec`.
- A forward targets a **pod**, a **Service** (its port goes to the target
  port, numbered or named, of one of the pods it selects) or a **label
  selector** (a workload's: the UI sends its `spec.selector.matchLabels`).
  Ready pods are picked first, then running ones, as kubectl does. Only TCP.
- The local port is the one asked for (409 when in use). With none asked
  for, it is the pod's own port number, or the Service's port, when that is
  free and not privileged; otherwise any free port.
- Unlike kubectl, **a forward outlives its pod**. A Service's or a
  workload's watches its pod. Once that pod starts terminating and another
  one is ready, it moves there on the same local port. Until then, the old
  pod still takes connections, so a rollout drops none. Against k3d,
  `kubectl rollout restart` passed 120 of 120 requests sent during it. If
  the connection is lost anyway, it reconnects with backoff
  (`Reconnecting`), each try reaching the cluster as the portal does by then
  (a renewed login, an edited kubeconfig). A forward to a named pod waits a
  minute for one of that name to be back, as a StatefulSet's is, then fails
  (`Failed`).
- **A connection that goes silent is lost.** After a sleep or a change of
  network nothing closes it, and client-go pings without minding whether
  anything answers. So a forward that hears nothing for 30s, not even an
  answer to its pings, reconnects (`adapters/kube/portforwarddial.go`).
- `POST /api/portforwards/{id}/reconnect` has one that is reconnecting or
  failed try again at once, on its port: the "Reconnect" button.
- Forwards are in memory (`app.PortForwards`). They outlive a config reload,
  and the portal exiting ends them. The UI lists them in the top bar while
  any runs (`PortForwardsMenu`), polled every 2s: they are the portal's own
  state, not a cluster's, so there is nothing to watch.
- oidc mode answers 405: a port opened in the hub's pod serves nobody.

## Cluster mode (`auth.mode: oidc`): proposed

The portal runs in the hub cluster. A browser can't open a TCP listener on
the user's machine, so the options depend on what is forwarded.

### HTTP services, in the browser

The portal reverse-proxies. Browser → portal → `pods/portforward` (preferred:
raw streams, so WebSockets and absolute paths work) or `services/proxy` →
pod, always with the user's own token, never the ServiceAccount.

Serving the proxied app under the portal's own origin
(`portal.example.com/fwd/...`) is **ruled out**:

1. The app's JavaScript would run on the portal's origin, so an XSS in, say,
   an old Grafana could make requests with the user's portal session. That
   breaks the access model: a forwarded app must never act as the user on
   the portal.
2. Apps with absolute paths (`/static/app.js`) break under a prefix, as
   they do behind `kubectl proxy`.

Instead, each forward gets **an origin of its own**:
`https://<random-id>.fwd.portal.example.com/`. This is how Codespaces,
Gitpod and Coder do it.

- **Config:** `portForward.domain: fwd.portal.example.com` in
  `application.yaml`, required to turn it on and never defaulted. It needs a
  wildcard DNS record and a wildcard TLS certificate (cert-manager DNS-01).
  The route to users carries the wildcard host to the same Service.
- **Forward record:** `{id, user (session), cluster, target, expiresAt}` in
  memory, beside the sessions (one replica, as sessions are today). The ID is
  random and unguessable, but it is not a credential.
- **Auth on the forward's origin:** the portal's session cookie is host-only
  and never reaches `*.fwd`. The first request to a forward's origin goes
  through a redirect: `portal.example.com/api/portforwards/{id}/open` mints a
  one-time code, then `<id>.fwd…/_auth?code=` swaps it for a cookie scoped
  to that host alone, bound to the session and the forward, and short-lived
  (it ends with the session or the forward, whichever ends first). The proxy
  checks it on every request, then acts with the session's token.
- **Isolation:** the forward's origin never serves portal UI or `/api`,
  sets no CORS, and strips the portal's cookies and headers from what it
  proxies. Responses keep their own CSP. What the app sets on its origin
  stays there.
- **Limits:** forwards per user, idle timeout, and request body size. Bytes
  flow through the hub and the API server, which is fine for dashboards but
  not for bulk data.
- **RBAC:** unchanged. `create` on `pods/portforward` (or `get` on
  `services/proxy`) as the user, and a 403 shows as anywhere else. Clusters
  reached by an `agent` (see `access-model.md`) tunnel the same way through
  it.

### Raw TCP (Postgres, Redis): only with a client on the user's machine

A browser can't give `psql` a port. That needs the CLI:
`kubernetic port-forward svc/db 5432`. It signs in to the portal with
a device-code flow (the session lives behind an HttpOnly cookie the CLI
can't read), dials a WebSocket to the hub, and the hub forwards each stream
to `pods/portforward` as the user.

It is worth building only for users without a kubeconfig, or for clusters
the user can't reach directly (`agent` mode). With direct access, it is
kubectl with an extra hop.

### Order

1. HTTP through per-forward origins, behind `portForward.domain`.
2. The CLI tunnel for TCP, when users without kubeconfigs ask for it.
