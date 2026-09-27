package app

import (
	"context"
	"testing"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// proxyCluster lists its Services, and answers the service proxy from
// replies: by Service name and path, a body or an error.
type proxyCluster struct {
	ClusterAPI
	services []domain.Object
	listErr  error
	replies  map[string]any
	// cluster is the hub's Cluster for it, if any.
	cluster domain.Object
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

func (c *proxyCluster) Get(_ context.Context, ref domain.ObjectRef) (domain.Object, error) {
	if c.cluster == nil {
		return nil, domain.NotFound("clusters %q not found", ref.Name)
	}
	return c.cluster, nil
}

func TestQueryRange(t *testing.T) {
	withMetrics := domain.Object{"metadata": map[string]any{"name": "hub"}, "spec": map[string]any{"metrics": map[string]any{
		"kind": "prometheus", "service": map[string]any{"namespace": "monitoring", "name": "prometheus-k8s", "port": "web"},
	}}}
	tests := []struct {
		name    string
		cluster domain.Object
		reply   any
		want    string
		status  int
	}{
		{"its own Prometheus", withMetrics, `{"status":"success","data":{"resultType":"matrix","result":[]}}`, `{"resultType":"matrix","result":[]}`, 0},
		{"no monitoring set up", domain.Object{"metadata": map[string]any{"name": "hub"}, "spec": map[string]any{}}, nil, "", 404},
		{"a query Prometheus refuses", withMetrics, `{"status":"error","errorType":"bad_data","error":"parse error"}`, "", 400},
		{"no Cluster", nil, nil, "", 404},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := &proxyCluster{cluster: tt.cluster, replies: map[string]any{"prometheus-k8s/api/v1/query_range": tt.reply}}
			got, err := NewService(oneClusterFleet{c}, 0, nil).QueryRange(context.Background(), "hub", domain.RangeQuery{Query: "up", Start: "0", End: "60", Step: "60s"})
			if tt.status != 0 {
				if domain.StatusOf(err) != tt.status {
					t.Fatalf("got %v, want a %d", err, tt.status)
				}
				return
			}
			if err != nil || string(got) != tt.want {
				t.Fatalf("got %s, %v; want %s", got, err, tt.want)
			}
		})
	}
}
