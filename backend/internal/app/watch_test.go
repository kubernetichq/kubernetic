package app

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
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

func expired() error {
	return &domain.Error{Status: 410, Reason: "Expired", Message: "too old resource version"}
}

// One object is watched from its own version, which a cluster forgets once it
// hasn't changed in a while: the watch catches up from it as it is now and
// carries on from now, rather than failing for its caller to get it again,
// at that same version, and fail again.
func TestWatchOfOneObjectCatchesUpFromAForgottenVersion(t *testing.T) {
	tests := []struct {
		name string
		now  domain.Object
		want []string
	}{
		{"unchanged", modified("web", "100").Object, []string{"prod-eu BOOKMARK 300"}},
		{"changed", modified("web", "200").Object, []string{"prod-eu MODIFIED 200", "prod-eu BOOKMARK 300"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := &watchCluster{fakeCluster: fakeCluster{objects: map[string][]domain.Object{"deployments": {tt.now}}}, script: []watchStep{
				{err: expired()},
				{events: []domain.WatchEvent{{Type: domain.Bookmark, ResourceVersion: "300"}}},
			}}
			svc := NewService(watchFleet{"prod-eu": c}, time.Second, nil)
			q := deployments("prod-eu", map[string]string{"prod-eu": "100"})
			q.Name = "web"
			ctx, cancel := context.WithCancel(context.Background())
			var got []string
			err := svc.Watch(ctx, q, func(e domain.WatchEvent) {
				got = append(got, e.Cluster+" "+e.Type+" "+e.ResourceVersion)
				if e.Type == domain.Bookmark {
					cancel()
				}
			})
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, tt.want) {
				t.Fatalf("events %v, want %v", got, tt.want)
			}
			if !slices.Equal(c.from, []string{"100", ""}) {
				t.Fatalf("watched from %q, want 100 then now", c.from)
			}
		})
	}
}

func TestWatchOfOneObjectGoneSinceItsVersionSaysDeleted(t *testing.T) {
	c := &watchCluster{script: []watchStep{{err: expired()}}}
	svc := NewService(watchFleet{"prod-eu": c}, time.Second, nil)
	q := deployments("prod-eu", map[string]string{"prod-eu": "100"})
	q.Name = "web"
	ctx, cancel := context.WithCancel(context.Background())
	var got []string
	err := svc.Watch(ctx, q, func(e domain.WatchEvent) {
		got = append(got, e.Type)
		cancel()
	})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, []string{domain.Deleted}) {
		t.Fatalf("events %v, want DELETED", got)
	}
}

// swappingFleet hands out its clients in turn, the last one from then on: a
// cluster reached anew after a sign-in or a kubeconfig change.
type swappingFleet struct {
	mu      sync.Mutex
	clients []*watchCluster
}

func (f *swappingFleet) Hub() string { return "hub" }

func (f *swappingFleet) Client(context.Context, string) (ClusterAPI, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	c := f.clients[0]
	if len(f.clients) > 1 {
		f.clients = f.clients[1:]
	}
	return c, nil
}

func TestWatchResumesOnTheClientReachingTheClusterNow(t *testing.T) {
	before := &watchCluster{script: []watchStep{{events: []domain.WatchEvent{modified("web", "101")}}}}
	after := &watchCluster{script: []watchStep{{events: []domain.WatchEvent{modified("web", "102")}}}}
	svc := NewService(&swappingFleet{clients: []*watchCluster{before, after}}, time.Second, nil)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error)
	go func() {
		done <- svc.Watch(ctx, deployments("prod-eu", map[string]string{"prod-eu": "100"}), func(e domain.WatchEvent) {
			if e.ResourceVersion == "102" {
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
		t.Fatal("the watch never resumed on the cluster's new client")
	}
	if len(before.from) != 1 || !slices.Equal(after.from, []string{"101"}) {
		t.Fatalf("watched from %v before and %v after, want 100 then 101 on the new client", before.from, after.from)
	}
}
