package app

import (
	"context"
	"testing"

	"github.com/harbur/kubernetic-idp/backend/internal/domain"
)

// proxyCluster lists its Services, and answers the service proxy from
// replies: by Service name and path, a body or an error.
type proxyCluster struct {
	ClusterAPI
	services []domain.Object
	listErr  error
	replies  map[string]any
}

func (c *proxyCluster) List(context.Context, domain.ListQuery) (domain.ObjectList, error) {
	return domain.ObjectList{Items: c.services}, c.listErr
}

func (c *proxyCluster) ProxyGet(_ context.Context, svc domain.ServiceRef, path string, _ map[string]string) ([]byte, error) {
	switch r := c.replies[svc.Name+path].(type) {
	case string:
		return []byte(r), nil
	case error:
		return nil, r
	}
	return nil, domain.NotFound("the server could not find the requested resource")
}

type oneClusterFleet struct{ c ClusterAPI }

func (f oneClusterFleet) Hub() string { return "hub" }
func (f oneClusterFleet) Client(context.Context, string) (ClusterAPI, error) {
	return f.c, nil
}

func promService(ns, name string) domain.Object {
	return domain.Object{
		"metadata": map[string]any{"namespace": ns, "name": name},
		"spec":     map[string]any{"ports": []any{map[string]any{"name": "web", "port": float64(9090)}}},
	}
}

func TestDiscoverMetrics(t *testing.T) {
	c := &proxyCluster{
		services: []domain.Object{promService("monitoring", "prometheus-k8s"), promService("team", "prometheus-old"), promService("locked", "prometheus"), promService("x", "prometheus-lookalike")},
		replies: map[string]any{
			"prometheus-k8s/api/v1/status/buildinfo":       `{"status":"success","data":{"version":"3.5.0"}}`,
			"prometheus-old/api/v1/query":                  `{"status":"success","data":{"resultType":"scalar"}}`,
			"prometheus/api/v1/status/buildinfo":           domain.Forbidden("services \"prometheus\" is forbidden"),
			"prometheus-lookalike/api/v1/status/buildinfo": "<html>",
		},
	}
	got, err := NewService(oneClusterFleet{c}, 0, nil).DiscoverMetrics(context.Background(), "hub")
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]domain.MetricsCandidate{
		"prometheus-k8s":       {Reachable: true, Version: "3.5.0"},
		"prometheus-old":       {Reachable: true},
		"prometheus":           {Message: "you may not reach it through the API server: that takes get on services/proxy in locked"},
		"prometheus-lookalike": {Message: "it answers, but not with the Prometheus HTTP API"},
	}
	if len(got) != len(want) {
		t.Fatalf("got %d candidates, want %d", len(got), len(want))
	}
	for _, m := range got {
		w := want[m.Service.Name]
		if m.Reachable != w.Reachable || m.Version != w.Version || m.Message != w.Message {
			t.Errorf("%s: got reachable=%v version=%q message=%q, want %+v", m.Service.Name, m.Reachable, m.Version, m.Message, w)
		}
	}

	c.listErr = domain.Forbidden("services is forbidden")
	if _, err := NewService(oneClusterFleet{c}, 0, nil).DiscoverMetrics(context.Background(), "hub"); domain.StatusOf(err) != 403 {
		t.Errorf("unlistable Services: got %v, want the 403", err)
	}
}
