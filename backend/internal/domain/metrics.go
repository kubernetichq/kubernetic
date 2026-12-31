package domain

import (
	"cmp"
	"crypto/x509"
	"encoding/base64"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// ServiceRef names a port of a Service the way the API server's service proxy
// does: /api/v1/namespaces/{namespace}/services/{scheme}:{name}:{port}/proxy/.
type ServiceRef struct {
	Namespace string
	Name      string
	// Port is the port's name, or its number when it has none.
	Port string
	// Scheme is http or https.
	Scheme string
}

// RouteRef is an OpenShift Route to a metrics API (OpenShift's own
// `thanos-querier`), as it was found when the cluster was set up: queried at
// https://{Host} with the caller's own credentials, since what is behind it
// (kube-rbac-proxy) checks their token itself, which the service proxy
// would have dropped. Host and CAData are recorded, not read on each query:
// those allowed to query (`cluster-monitoring-view`) may read neither the
// Route nor the router's CA. So, as a `Cluster`'s `spec.server`, whoever may
// edit Clusters says where users' credentials go.
type RouteRef struct {
	Namespace string
	Name      string
	// Host is the Route's host: a DNS name alone, no scheme, port or path.
	Host string
	// CAData is PEM of the CAs its certificate is signed by (the router's);
	// empty: the system's roots.
	CAData []byte
}

// MetricsTarget is where a cluster's metrics are queried: a Service, through
// the API server's service proxy, unless Route names an OpenShift Route.
type MetricsTarget struct {
	Service ServiceRef
	Route   *RouteRef
}

// String names it in messages: `namespace/name`, or `route namespace/name`.
func (t MetricsTarget) String() string {
	if t.Route != nil {
		return "route " + t.Route.Namespace + "/" + t.Route.Name
	}
	return t.Service.Namespace + "/" + t.Service.Name
}

// RouteHost is where a Route is served over TLS: the host a router admitted
// it under, else the one it asks for. "" when it has no TLS, or no host.
func RouteHost(route Object) string {
	spec, _ := route["spec"].(map[string]any)
	if tls, _ := spec["tls"].(map[string]any); tls == nil {
		return ""
	}
	status, _ := route["status"].(map[string]any)
	ingress, _ := status["ingress"].([]any)
	for _, in := range ingress {
		in, _ := in.(map[string]any)
		host, _ := in["host"].(string)
		conditions, _ := in["conditions"].([]any)
		for _, c := range conditions {
			c, _ := c.(map[string]any)
			if c["type"] == "Admitted" && c["status"] == "True" && host != "" {
				return host
			}
		}
	}
	host, _ := spec["host"].(string)
	return host
}

// Kinds of server a MetricsCandidate can be. Both answer the Prometheus HTTP API.
const (
	MetricsPrometheus = "prometheus"
	MetricsThanos     = "thanos"
)

// OpenShift's own monitoring: the Thanos Querier in front of its Prometheuses,
// whose ports all take a bearer token, reached through its Route.
const (
	OpenShiftMonitoringNamespace = "openshift-monitoring"
	OpenShiftQuerier             = "thanos-querier"
)

// MetricsCandidate is a Service that looks like it answers the Prometheus
// HTTP API, found among a cluster's Services, or OpenShift's Route to its
// querier, for a person to choose from.
type MetricsCandidate struct {
	MetricsTarget
	// Kind is what it looks like: MetricsPrometheus or MetricsThanos.
	Kind string
	// Reachable is whether it answered the Prometheus API, as the caller.
	// Version is the version it reported then, if any.
	Reachable bool
	Version   string
	// Message says why it isn't reachable.
	Message string
}

// Names that mention Prometheus but don't serve its query API.
// Grafana: kube-prometheus-stack names it after itself (`…-prometheus-…-grafana`).
var notQueryAPIs = []string{"operator", "exporter", "alertmanager", "pushgateway", "adapter", "kube-state", "blackbox", "reloader", "node", "grafana"}

// MetricsCandidates picks, from a cluster's Services, those that look like a
// Prometheus or a Thanos Querier, by their names and the labels charts and
// operators give them, best first: a querier (which may front several
// Prometheuses, and enforce tenancy) before a Prometheus. A headless Service,
// such as the `prometheus-operated` Prometheus Operator makes, only counts
// when no other Service in its namespace stands for the same kind. None of
// them is verified: that takes asking each one.
func MetricsCandidates(services []Object) []MetricsCandidate {
	type found struct {
		MetricsCandidate
		headless bool
	}
	var all []found
	for _, svc := range services {
		kind := metricsKind(svc)
		if kind == "" {
			continue
		}
		spec, _ := svc["spec"].(map[string]any)
		port, scheme, ok := queryPort(spec)
		if !ok {
			continue
		}
		all = append(all, found{
			MetricsCandidate: MetricsCandidate{Kind: kind, MetricsTarget: MetricsTarget{Service: ServiceRef{Namespace: svc.Namespace(), Name: svc.Name(), Port: port, Scheme: scheme}}},
			headless:         spec["clusterIP"] == "None",
		})
	}
	var kept []MetricsCandidate
	for _, c := range all {
		if c.headless && slices.ContainsFunc(all, func(o found) bool {
			return !o.headless && o.Kind == c.Kind && o.Service.Namespace == c.Service.Namespace
		}) {
			continue
		}
		kept = append(kept, c.MetricsCandidate)
	}
	slices.SortStableFunc(kept, func(a, b MetricsCandidate) int {
		return cmp.Or(
			cmp.Compare(kindRank(a.Kind), kindRank(b.Kind)),
			cmp.Compare(a.Service.Namespace, b.Service.Namespace),
			cmp.Compare(a.Service.Name, b.Service.Name),
		)
	})
	return kept
}

func kindRank(kind string) int {
	if kind == MetricsThanos {
		return 0
	}
	return 1
}

// metricsKind is what svc looks like, from its name and the name labels of
// Helm charts (`app.kubernetes.io/name`, `app`) and kube-prometheus
// (`app.kubernetes.io/component`); "" when it looks like neither.
func metricsKind(svc Object) string {
	labels, _ := svc.Metadata()["labels"].(map[string]any)
	names := []string{strings.ToLower(svc.Name())}
	for _, k := range []string{"app.kubernetes.io/name", "app.kubernetes.io/component", "app"} {
		if v, ok := labels[k].(string); ok {
			names = append(names, strings.ToLower(v))
		}
	}
	has := func(s string) bool {
		return slices.ContainsFunc(names, func(n string) bool { return strings.Contains(n, s) })
	}
	switch {
	case has("thanos") && (has("query") || has("querier")) && !has("frontend"):
		return MetricsThanos
	case has("prometheus") && !slices.ContainsFunc(notQueryAPIs, func(s string) bool { return strings.Contains(names[0], s) }):
		return MetricsPrometheus
	}
	return ""
}

// queryPort is the port of a Service's spec that serves the query API: the
// one named like it (web, http, https, http-web), else 9090 or Thanos' 10902.
// Not just any single port: kube-prometheus-stack names the Services it
// scrapes (`…-kube-prometheus-coredns`) after itself, on `http-metrics`.
func queryPort(spec map[string]any) (port, scheme string, ok bool) {
	ports, _ := spec["ports"].([]any)
	pick := func(p map[string]any) (string, string, bool) {
		name, _ := p["name"].(string)
		scheme := "http"
		if strings.Contains(name, "https") || p["appProtocol"] == "https" {
			scheme = "https"
		}
		if name != "" {
			return name, scheme, true
		}
		n, ok := number(p["port"])
		return strconv.Itoa(n), scheme, ok
	}
	var all []map[string]any
	for _, p := range ports {
		if m, ok := p.(map[string]any); ok {
			all = append(all, m)
		}
	}
	for _, want := range []string{"web", "http-web", "https-web", "http", "https", "http-query"} {
		for _, p := range all {
			if p["name"] == want {
				return pick(p)
			}
		}
	}
	for _, p := range all {
		if n, _ := number(p["port"]); n == 9090 || n == 10902 {
			return pick(p)
		}
	}
	return "", "", false
}

// number reads a JSON number, however it was decoded.
func number(v any) (int, bool) {
	switch n := v.(type) {
	case int:
		return n, true
	case int64:
		return int(n), true
	case float64:
		return int(n), true
	}
	return 0, false
}

// GuessProvider guesses who runs a cluster from its API server's URL.
func GuessProvider(server string) string {
	switch {
	case strings.Contains(server, ".eks.amazonaws.com"):
		return "eks"
	case strings.Contains(server, ".azmk8s.io"):
		return "aks"
	case strings.Contains(server, "127.0.0.1"), strings.Contains(server, "localhost"):
		return "kind"
	case strings.Contains(server, "://api.") && strings.HasSuffix(server, ":6443"):
		// How OpenShift's installer names it: api.<cluster>.<domain>:6443.
		return "openshift"
	default:
		// GKE endpoints are bare IPs; it is the likeliest managed provider behind one.
		return "gke"
	}
}

// ClusterCandidate is a cluster the IDP can reach by name before a `Cluster`
// registers it: the hub, and in kubeconfig mode each context.
type ClusterCandidate struct {
	Name     string
	Server   string
	Provider string
	// Hub is whether it is the hub.
	Hub bool
}

// MetricsSourceName is what a named metrics source may be called, as a
// widget's `source` names it: `namespace/name` of its Service or Route (what
// discovery names it), or a DNS label of one's own.
var MetricsSourceName = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?(/[a-z0-9]([-.a-z0-9]{0,251}[a-z0-9])?)?$`)

// metricsEntry is one of a `Cluster`'s `spec.metrics`, and where it is, for messages.
type metricsEntry struct {
	m     map[string]any
	where string
}

// metricsEntries are a `Cluster`'s `spec.metrics`: a list of Prometheuses,
// each a Service or a Route, at most one `default: true`.
func metricsEntries(spec map[string]any) []metricsEntry {
	list, _ := spec["metrics"].([]any)
	var out []metricsEntry
	for i, e := range list {
		if e, ok := e.(map[string]any); ok {
			out = append(out, metricsEntry{e, "spec.metrics[" + strconv.Itoa(i) + "]"})
		}
	}
	return out
}

// ClusterMetricsOf is where a `Cluster`'s metrics are queried: the Service or
// the Route of the entry of its `spec.metrics` named `source` (a Prometheus
// apart, such as an operator's own), else of its default: the one marked
// `default: true`, or the only one. A source a cluster doesn't name is in its
// default Prometheus. A 404 when there is none.
func ClusterMetricsOf(cluster Object, source string) (MetricsTarget, error) {
	spec, _ := cluster["spec"].(map[string]any)
	entries := metricsEntries(spec)
	if source != "" && !MetricsSourceName.MatchString(source) {
		return MetricsTarget{}, BadRequest("metrics source %q is neither namespace/name nor a DNS label", source)
	}
	var picked *metricsEntry
	for i, e := range entries {
		if name, _ := e.m["name"].(string); source != "" && name == source {
			picked = &entries[i]
			break
		}
	}
	if picked == nil {
		for i, e := range entries {
			if d, _ := e.m["default"].(bool); d {
				picked = &entries[i]
				break
			}
		}
	}
	if picked == nil && len(entries) == 1 {
		picked = &entries[0]
	}
	switch {
	case picked == nil && len(entries) == 0:
		return MetricsTarget{}, NotFound("cluster %s has no monitoring set up: its Cluster's spec.metrics names no Service", cluster.Name())
	case picked == nil:
		return MetricsTarget{}, NotFound("cluster %s has no default metrics source: mark one of its Cluster's spec.metrics default: true", cluster.Name())
	}
	m, where := picked.m, picked.where
	if r, ok := m["route"].(map[string]any); ok {
		route, err := routeOf(cluster.Name(), where, r)
		if err != nil {
			return MetricsTarget{}, err
		}
		return MetricsTarget{Route: &route}, nil
	}
	svc, err := serviceOf(cluster.Name(), where, m)
	return MetricsTarget{Service: svc}, err
}

// dnsName is a host as a Route has it: a DNS name, nothing else.
var dnsName = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$`)

func routeOf(cluster, where string, r map[string]any) (RouteRef, error) {
	var ref RouteRef
	ref.Namespace, _ = r["namespace"].(string)
	ref.Name, _ = r["name"].(string)
	ref.Host, _ = r["host"].(string)
	if ref.Namespace == "" || ref.Name == "" || ref.Host == "" {
		return RouteRef{}, NotFound("cluster %s has no monitoring set up: its Cluster's %s.route needs a namespace, a name and a host", cluster, where)
	}
	if len(ref.Host) > 253 || !dnsName.MatchString(ref.Host) {
		return RouteRef{}, BadRequest("cluster %s: %s.route.host %q is not a DNS name", cluster, where, ref.Host)
	}
	if ca, _ := r["caData"].(string); ca != "" {
		pem, err := base64.StdEncoding.DecodeString(ca)
		if err != nil || !x509.NewCertPool().AppendCertsFromPEM(pem) {
			return RouteRef{}, BadRequest("cluster %s: %s.route.caData is not base64 of PEM certificates", cluster, where)
		}
		ref.CAData = pem
	}
	return ref, nil
}

func serviceOf(cluster, where string, m map[string]any) (ServiceRef, error) {
	svc, _ := m["service"].(map[string]any)
	ref := ServiceRef{Scheme: "http"}
	ref.Namespace, _ = svc["namespace"].(string)
	ref.Name, _ = svc["name"].(string)
	switch p := svc["port"].(type) {
	case string:
		ref.Port = p
	default:
		if n, ok := number(p); ok {
			ref.Port = strconv.Itoa(n)
		}
	}
	if s, ok := svc["scheme"].(string); ok && s != "" {
		ref.Scheme = s
	}
	if ref.Namespace == "" || ref.Name == "" || ref.Port == "" {
		return ServiceRef{}, NotFound("cluster %s has no monitoring set up: its Cluster's %s names no Service", cluster, where)
	}
	if ref.Scheme != "http" && ref.Scheme != "https" {
		return ServiceRef{}, BadRequest("cluster %s: %s.service.scheme %q is neither http nor https", cluster, where, ref.Scheme)
	}
	return ref, nil
}

// RangeQuery is a PromQL range query, as Prometheus' /api/v1/query_range
// takes it: start and end as RFC 3339 or Unix seconds, step as a duration
// or seconds.
type RangeQuery struct {
	// Source names one of the Cluster's `spec.metrics`; "" its default.
	Source string
	Query  string
	Start  string
	End    string
	Step   string
}
