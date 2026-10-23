# Metrics

**Status:** Accepted and built: a Service through the service proxy, and
OpenShift's querier through its Route. OpenShift's per-namespace port is
proposed, not built.

Charts over time (`timeseries` widgets, stat trends, metrics tabs) query a
cluster's Prometheus with PromQL, always as the user. Where that Prometheus
is, is the `Cluster`'s `spec.metrics`, chosen when the cluster is set up
("Find Prometheus", `GET /api/clusters/{cluster}/metrics/discovery`) and
never named by a request. Current CPU and memory come from metrics-server
instead (see `CLAUDE.md`).

## A Service, through the API server

```yaml
spec:
  metrics:
    kind: prometheus            # or thanos
    service: { namespace: monitoring, name: prometheus-k8s, port: web, scheme: http }
```

Queries go through the API server's service proxy
(`/api/v1/namespaces/{ns}/services/{scheme}:{name}:{port}/proxy/...`) with
the user's own credentials. RBAC answers: the user needs `get` on
`services/proxy` in that namespace. Nothing is installed, and the portal
holds no credentials of Prometheus.

## OpenShift: its querier's Route

OpenShift ships Prometheus, and a Thanos Querier in front of it, in
`openshift-monitoring`. Its seed's metrics are the same as anywhere
(cAdvisor, kubelet, kube-state-metrics, node-exporter): every chart and
stat of the seed that has data on a cluster answered unchanged on OpenShift
4.22. But the service proxy can't reach it:

- Every port there sits behind kube-rbac-proxy (oauth-proxy before), which
  takes the user's bearer token and checks it with a TokenReview and a
  SubjectAccessReview.
- The API server drops the `Authorization` header once it has authenticated
  a request, so through the service proxy the token never arrives: a 401,
  whatever the user's RBAC. And users rarely have `services/proxy` there.

So on OpenShift the querier is reached the way OpenShift means it to be,
at its Route, with the user's credentials:

```yaml
spec:
  metrics:
    kind: thanos
    route:
      namespace: openshift-monitoring
      name: thanos-querier
      host: thanos-querier-openshift-monitoring.apps.example.com
      caData: <base64 PEM of the router's CA>   # omitted: the system's roots
```

- **Discovery** finds the `thanos-querier` Service of `openshift-monitoring`
  and offers the Route in place of every Service there (none of them
  answers through the proxy). It reads the Route (its admitted host, served
  over TLS only) and the router's CA (`openshift-config-managed/
  default-ingress-cert`), as the user, and asks the querier its build info.
- **Host and CA are recorded, not read at query time.** Those allowed to
  query, `cluster-monitoring-view` (`get` on `prometheuses/api` and on
  namespaces), may read neither the Route nor the CA. So registering needs
  someone who can read them (a cluster admin), and querying doesn't.
- **Queries** go to `https://{host}` (`RouteGet`) with the cluster's
  credentials for the user: a kubeconfig's token or exec plugin, oidc
  mode's user token. Never its TLS client certificate or its API server's
  CA and server name, which are the API server's. No redirect is followed
  (oauth-proxy's sign-in would take the credentials elsewhere). A 403 says
  what the querier said (`Forbidden (user=…, verb=get,
  resource=prometheuses, subresource=api)`).
- **Who says where credentials go.** As with `spec.server` and
  `spec.caData`, whoever may edit Clusters says where users' credentials
  are sent. The host is checked to be a DNS name alone (no scheme, port,
  path or credentials) and is never taken from a request, so a request
  can't steer a token anywhere the `Cluster` doesn't already say.
- **What needs a bearer token.** kube-rbac-proxy takes tokens, not client
  certificates: run locally, `oc login`'s token works; a context with a
  client certificate gets a 401 saying so. In oidc mode, the user's IdP
  token works only where the cluster trusts the IdP (OpenShift's external
  OIDC), as for its API server.

### Proposed: users without `cluster-monitoring-view`

The querier's `tenancy` port (9092) answers any user for one namespace
they may see (`?namespace=`, checked as `get` on `pods.metrics.k8s.io`
there), and rejects matchers outside it. Pod and workload charts would fit:
each names one namespace. Node and cluster-wide ones wouldn't, and a scope
of several namespaces would need a query each. The port isn't on the Route,
so it is reachable only from inside the cluster: through an agent
(`access.mode: agent`) once there is one.
