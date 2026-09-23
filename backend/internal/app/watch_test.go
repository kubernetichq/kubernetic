package app

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// watchStep is one call to Watch: the events it streams, then how it ends.
type watchStep struct {
	events []domain.WatchEvent
	err    error
}

// watchCluster plays one step per call to Watch, recording the version each
// started from. Past its script, a watch waits for its context.
type watchCluster struct {
	fakeCluster
	mu     sync.Mutex
	script []watchStep
	from   []string
}

func (c *watchCluster) Watch(ctx context.Context, _ domain.ListQuery, _, rv string, fn func(domain.WatchEvent)) error {
	c.mu.Lock()
	c.from = append(c.from, rv)
	var step *watchStep
	if len(c.script) > 0 {
		step, c.script = &c.script[0], c.script[1:]
	}
	c.mu.Unlock()
	if step == nil {
		<-ctx.Done()
		return nil
	}
	for _, e := range step.events {
		fn(e)
	}
	return step.err
}

type watchFleet map[string]*watchCluster

func (f watchFleet) Hub() string { return "hub" }

func (f watchFleet) Client(_ context.Context, name string) (ClusterAPI, error) {
	if c, ok := f[name]; ok {
		return c, nil
	}
	return nil, domain.Unavailable("no route to %s", name)
}

func modified(name, rv string) domain.WatchEvent {
	return domain.WatchEvent{Type: domain.Modified, Object: domain.Object{"metadata": map[string]any{"name": name, "resourceVersion": rv}}}
}

func deployments(cluster string, rvs map[string]string) domain.WatchQuery {
	return domain.WatchQuery{ListQuery: domain.ListQuery{TypeRef: domain.TypeRef{Cluster: cluster, Group: "apps", Version: "v1", Resource: "deployments"}}, ResourceVersions: rvs}
}

func TestWatchResumesFromTheLastVersionSeen(t *testing.T) {
	c := &watchCluster{script: []watchStep{
		// The API server closes the stream, as it does every few minutes.
		{events: []domain.WatchEvent{modified("web", "101"), {Type: domain.Bookmark, ResourceVersion: "105"}}},
		{events: []domain.WatchEvent{modified("web", "107")}},
	}}
	svc := NewService(watchFleet{"prod-eu": c}, time.Second, nil)
	ctx, cancel := context.WithCancel(context.Background())
	var got []string
	done := make(chan error)
	go func() {
		done <- svc.Watch(ctx, deployments("prod-*", map[string]string{"prod-eu": "100"}), func(e domain.WatchEvent) {
			got = append(got, e.Cluster+" "+e.Type+" "+e.ResourceVersion)
			if e.Object != nil && e.Object[domain.ClusterField] != "prod-eu" {
				t.Errorf("object not tagged with its cluster: %v", e.Object)
			}
			if e.ResourceVersion == "107" {
				cancel()
			}
		})
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("watch did not end")
	}
	want := []string{"prod-eu MODIFIED 101", "prod-eu BOOKMARK 105", "prod-eu MODIFIED 107"}
	if !slices.Equal(got, want) {
		t.Fatalf("events %v, want %v", got, want)
	}
	if !slices.Equal(c.from[:2], []string{"100", "105"}) {
		t.Fatalf("watched from %v, want 100 then 105", c.from)
	}
}

func TestWatchEndsWhenOneClusterFails(t *testing.T) {
	gone := &watchCluster{script: []watchStep{{err: &domain.Error{Status: 410, Reason: "Expired", Message: "too old resource version"}}}}
	fine := &watchCluster{}
	svc := NewService(watchFleet{"prod-eu": gone, "prod-us": fine}, time.Second, nil)
	err := svc.Watch(context.Background(), deployments("prod-*", map[string]string{"prod-eu": "1", "prod-us": "1"}), func(domain.WatchEvent) {})
	if domain.StatusOf(err) != 410 {
		t.Fatalf("want 410, got %v", err)
	}
}

func TestWatchRefusesClustersOutsideTheQuery(t *testing.T) {
	tests := []struct {
		name    string
		cluster string
		rvs     map[string]string
	}{
		{"no versions", "prod-eu", nil},
		{"other cluster", "prod-eu", map[string]string{"prod-us": "1"}},
		{"outside the glob", "prod-*", map[string]string{"dev": "1"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := NewService(watchFleet{"prod-eu": {}, "prod-us": {}, "dev": {}}, time.Second, nil)
			err := svc.Watch(context.Background(), deployments(tt.cluster, tt.rvs), func(domain.WatchEvent) {})
			if domain.StatusOf(err) != 400 {
				t.Fatalf("want 400, got %v", err)
			}
		})
	}
}
