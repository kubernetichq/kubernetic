package domain

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/pem"
	"math/big"
	"slices"
	"strings"
	"testing"
	"time"
)

func svc(ns, name string, labels map[string]any, headless bool, ports ...map[string]any) Object {
	spec := map[string]any{"ports": func() []any {
		out := make([]any, len(ports))
		for i, p := range ports {
			out[i] = p
		}
		return out
	}()}
	if headless {
		spec["clusterIP"] = "None"
	}
	return Object{"metadata": map[string]any{"namespace": ns, "name": name, "labels": labels}, "spec": spec}
}

func port(name string, n float64) map[string]any { return map[string]any{"name": name, "port": n} }

func TestMetricsCandidates(t *testing.T) {
	tests := []struct {
		name     string
		services []Object
		want     []string
	}{
		{"kube-prometheus", []Object{
			svc("monitoring", "prometheus-k8s", map[string]any{"app.kubernetes.io/name": "prometheus"}, false, port("web", 9090), port("reloader-web", 8080)),
			svc("monitoring", "prometheus-operated", map[string]any{"operated-prometheus": "true"}, true, port("web", 9090)),
			svc("monitoring", "prometheus-operator", map[string]any{"app.kubernetes.io/name": "prometheus-operator"}, false, port("https", 8443)),
			svc("monitoring", "alertmanager-main", nil, false, port("web", 9093)),
		}, []string{"prometheus monitoring/prometheus-k8s:web http"}},
		{"only the operator's governing Service", []Object{
			svc("obs", "prometheus-operated", nil, true, port("web", 9090)),
		}, []string{"prometheus obs/prometheus-operated:web http"}},
		{"a querier comes first, and https is kept", []Object{
			svc("monitoring", "kps-kube-prometheus-prometheus", map[string]any{"app": "kube-prometheus-stack-prometheus"}, false, port("http-web", 9090)),
			svc("openshift-monitoring", "thanos-querier", map[string]any{"app.kubernetes.io/name": "thanos-query"}, false, port("web", 9091), port("tenancy", 9092)),
			svc("kube-system", "kps-kube-prometheus-coredns", map[string]any{"app": "kube-prometheus-stack-coredns"}, false, port("http-metrics", 9153)),
			svc("monitoring", "kps-prometheus-node-exporter", nil, false, port("http-metrics", 9100)),
			// Grafana, which kube-prometheus-stack names after itself, on the port a Prometheus would have.
			svc("monitoring", "prometheus-community-grafana", map[string]any{"app.kubernetes.io/name": "grafana"}, false, port("http-web", 80)),
		}, []string{"thanos openshift-monitoring/thanos-querier:web http", "prometheus monitoring/kps-kube-prometheus-prometheus:http-web http"}},
		{"an unnamed port by number", []Object{
			svc("metrics", "prometheus-server", map[string]any{"app": "prometheus"}, false, map[string]any{"port": float64(9090)}, map[string]any{"port": float64(8080)}),
			svc("metrics", "thanos-query-frontend", nil, false, port("http", 9090)),
			svc("tenancy", "prometheus", nil, false, port("https", 9091)),
		}, []string{"prometheus metrics/prometheus-server:9090 http", "prometheus tenancy/prometheus:https https"}},
		{"nothing like it", []Object{svc("default", "kubernetes", nil, false, port("https", 443))}, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var got []string
			for _, c := range MetricsCandidates(tt.services) {
				got = append(got, c.Kind+" "+c.Service.Namespace+"/"+c.Service.Name+":"+c.Service.Port+" "+c.Service.Scheme)
			}
			if !slices.Equal(got, tt.want) {
				t.Errorf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func cluster(spec map[string]any) Object {
	return Object{"metadata": map[string]any{"name": "prod-eu"}, "spec": spec}
}

func TestClusterMetricsOf(t *testing.T) {
	tests := []struct {
		name       string
		cluster    Object
		want       ServiceRef
		wantErr    string
		wantStatus int
	}{
		{
			"full spec, default scheme",
			cluster(map[string]any{"metrics": []any{map[string]any{"service": map[string]any{"namespace": "monitoring", "name": "prometheus-k8s", "port": "web"}}}}),
			ServiceRef{Namespace: "monitoring", Name: "prometheus-k8s", Port: "web", Scheme: "http"},
			"", 0,
		},
		{
			"explicit https scheme",
			cluster(map[string]any{"metrics": []any{map[string]any{"service": map[string]any{"namespace": "monitoring", "name": "thanos", "port": "web", "scheme": "https"}}}}),
			ServiceRef{Namespace: "monitoring", Name: "thanos", Port: "web", Scheme: "https"},
			"", 0,
		},
		{
			"numeric port",
			cluster(map[string]any{"metrics": []any{map[string]any{"service": map[string]any{"namespace": "monitoring", "name": "prometheus", "port": float64(9090)}}}}),
			ServiceRef{Namespace: "monitoring", Name: "prometheus", Port: "9090", Scheme: "http"},
			"", 0,
		},
		{
			"no spec.metrics at all",
			cluster(nil),
			ServiceRef{},
			"cluster prod-eu has no monitoring set up", 404,
		},
		{
			"missing service name",
			cluster(map[string]any{"metrics": []any{map[string]any{"service": map[string]any{"namespace": "monitoring", "port": "web"}}}}),
			ServiceRef{},
			"cluster prod-eu has no monitoring set up", 404,
		},
		{
			"invalid scheme",
			cluster(map[string]any{"metrics": []any{map[string]any{"service": map[string]any{"namespace": "monitoring", "name": "prometheus", "port": "web", "scheme": "ftp"}}}}),
			ServiceRef{},
			`spec.metrics[0].service.scheme "ftp" is neither http nor https`, 400,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := ClusterMetricsOf(tt.cluster, "")
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				if got.Route != nil || got.Service != tt.want {
					t.Fatalf("got %+v, want %+v", got, tt.want)
				}
				return
			}
			e := AsError(err)
			if e.Status != tt.wantStatus || !strings.Contains(e.Message, tt.wantErr) {
				t.Fatalf("got status=%d message=%q, want status=%d containing %q", e.Status, e.Message, tt.wantStatus, tt.wantErr)
			}
		})
	}
}

// testCA is PEM of a self-signed CA, as a router's is.
func testCA(t *testing.T) []byte {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "router-ca"}, NotAfter: time.Now().Add(time.Hour), IsCA: true, BasicConstraintsValid: true}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
}

func TestClusterMetricsOfSource(t *testing.T) {
	crunchy := map[string]any{"name": "postgres-operator/crunchy-prometheus", "kind": "prometheus", "service": map[string]any{"namespace": "postgres-operator", "name": "crunchy-prometheus", "port": float64(9090)}}
	// The default isn't first: it is the one marked.
	c := cluster(map[string]any{"metrics": []any{
		crunchy,
		map[string]any{"name": "monitoring/prometheus-k8s", "kind": "prometheus", "default": true, "service": map[string]any{"namespace": "monitoring", "name": "prometheus-k8s", "port": "web"}},
		map[string]any{"name": "postgres", "service": map[string]any{"namespace": "pg", "name": "prom", "port": "web"}},
		map[string]any{"name": "broken", "service": map[string]any{"namespace": "x", "name": "y", "port": "web", "scheme": "ftp"}},
	}})
	k8s := ServiceRef{Namespace: "monitoring", Name: "prometheus-k8s", Port: "web", Scheme: "http"}
	tests := []struct {
		name       string
		cluster    Object
		source     string
		want       ServiceRef
		wantErr    string
		wantStatus int
	}{
		{"the default", c, "", k8s, "", 0},
		{"the default by its name", c, "monitoring/prometheus-k8s", k8s, "", 0},
		{"a source by namespace/name", c, "postgres-operator/crunchy-prometheus", ServiceRef{Namespace: "postgres-operator", Name: "crunchy-prometheus", Port: "9090", Scheme: "http"}, "", 0},
		{"a source by a name of its own", c, "postgres", ServiceRef{Namespace: "pg", Name: "prom", Port: "web", Scheme: "http"}, "", 0},
		{"a source it doesn't name: the default", c, "argocd/argocd-prometheus", k8s, "", 0},
		{"a broken source says which", c, "broken", ServiceRef{}, `spec.metrics[3].service.scheme "ftp"`, 400},
		{"a path", c, "../x", ServiceRef{}, "is neither namespace/name nor a DNS label", 400},
		{"more than namespace/name", c, "a/b/c", ServiceRef{}, "is neither namespace/name nor a DNS label", 400},
		{"the only one is the default, unmarked", cluster(map[string]any{"metrics": []any{crunchy}}), "", ServiceRef{Namespace: "postgres-operator", Name: "crunchy-prometheus", Port: "9090", Scheme: "http"}, "", 0},
		{
			"several, none marked default",
			cluster(map[string]any{"metrics": []any{crunchy, map[string]any{"name": "postgres", "service": map[string]any{"namespace": "p", "name": "prom", "port": "web"}}}}),
			"argocd", ServiceRef{}, "has no default metrics source", 404,
		},
		{"an empty list", cluster(map[string]any{"metrics": []any{}}), "", ServiceRef{}, "has no monitoring set up", 404},
		{"an object, not a list: none", cluster(map[string]any{"metrics": map[string]any{"service": map[string]any{"namespace": "monitoring", "name": "prometheus-k8s", "port": "web"}}}), "", ServiceRef{}, "has no monitoring set up", 404},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := ClusterMetricsOf(tt.cluster, tt.source)
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				if got.Route != nil || got.Service != tt.want {
					t.Fatalf("got %+v, want %+v", got, tt.want)
				}
				return
			}
			e := AsError(err)
			if e.Status != tt.wantStatus || !strings.Contains(e.Message, tt.wantErr) {
				t.Fatalf("got status=%d message=%q, want status=%d containing %q", e.Status, e.Message, tt.wantStatus, tt.wantErr)
			}
		})
	}
}

func TestClusterMetricsOfRoute(t *testing.T) {
	route := func(r map[string]any) Object {
		return cluster(map[string]any{"metrics": []any{map[string]any{"kind": "thanos", "route": r}}})
	}
	host := "thanos-querier-openshift-monitoring.apps.example.com"
	tests := []struct {
		name       string
		cluster    Object
		wantCA     bool
		wantErr    string
		wantStatus int
	}{
		{"the router's CA", route(map[string]any{"namespace": "openshift-monitoring", "name": "thanos-querier", "host": host, "caData": base64.StdEncoding.EncodeToString(testCA(t))}), true, "", 0},
		{"the system's roots", route(map[string]any{"namespace": "openshift-monitoring", "name": "thanos-querier", "host": host}), false, "", 0},
		{"no host", route(map[string]any{"namespace": "openshift-monitoring", "name": "thanos-querier"}), false, "needs a namespace, a name and a host", 404},
		{"a URL for a host", route(map[string]any{"namespace": "openshift-monitoring", "name": "thanos-querier", "host": "https://evil.example.com/x"}), false, "is not a DNS name", 400},
		{"a host with a port", route(map[string]any{"namespace": "openshift-monitoring", "name": "thanos-querier", "host": host + ":8443"}), false, "is not a DNS name", 400},
		{"a host with credentials", route(map[string]any{"namespace": "openshift-monitoring", "name": "thanos-querier", "host": "me@" + host}), false, "is not a DNS name", 400},
		{"a CA that isn't one", route(map[string]any{"namespace": "openshift-monitoring", "name": "thanos-querier", "host": host, "caData": base64.StdEncoding.EncodeToString([]byte("nope"))}), false, "caData is not base64 of PEM", 400},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := ClusterMetricsOf(tt.cluster, "")
			if tt.wantErr != "" {
				e := AsError(err)
				if e == nil || e.Status != tt.wantStatus || !strings.Contains(e.Message, tt.wantErr) {
					t.Fatalf("got %v, want a %d containing %q", err, tt.wantStatus, tt.wantErr)
				}
				return
			}
			if err != nil || got.Route == nil {
				t.Fatalf("got %+v, %v; want a Route", got, err)
			}
			if got.Route.Host != host || got.Route.Namespace != "openshift-monitoring" || got.Route.Name != "thanos-querier" || (len(got.Route.CAData) > 0) != tt.wantCA {
				t.Fatalf("got %+v", got.Route)
			}
		})
	}
}

func TestRouteHost(t *testing.T) {
	tls := map[string]any{"termination": "reencrypt"}
	admitted := func(host, status string) map[string]any {
		return map[string]any{"host": host, "conditions": []any{map[string]any{"type": "Admitted", "status": status}}}
	}
	tests := []struct {
		name  string
		route Object
		want  string
	}{
		{"admitted under the host it asked for", Object{"spec": map[string]any{"host": "a.apps", "tls": tls}, "status": map[string]any{"ingress": []any{admitted("a.apps", "True")}}}, "a.apps"},
		{"admitted under a router's own host", Object{"spec": map[string]any{"tls": tls}, "status": map[string]any{"ingress": []any{admitted("b.apps", "False"), admitted("c.apps", "True")}}}, "c.apps"},
		{"not admitted yet", Object{"spec": map[string]any{"host": "a.apps", "tls": tls}}, "a.apps"},
		{"no TLS", Object{"spec": map[string]any{"host": "a.apps"}, "status": map[string]any{"ingress": []any{admitted("a.apps", "True")}}}, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := RouteHost(tt.route); got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestGuessProvider(t *testing.T) {
	for server, want := range map[string]string{
		"https://ABC.gr7.eu-west-1.eks.amazonaws.com":     "eks",
		"https://shop-dns-1.hcp.westeurope.azmk8s.io:443": "aks",
		"https://127.0.0.1:6443":                          "kind",
		"https://api.ocp.example.com:6443":                "openshift",
		"https://api.crc.testing:6443":                    "openshift",
		"https://34.90.1.2":                               "gke",
	} {
		if got := GuessProvider(server); got != want {
			t.Errorf("GuessProvider(%q) = %q, want %q", server, got, want)
		}
	}
}
