package domain

import (
	"slices"
	"testing"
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
