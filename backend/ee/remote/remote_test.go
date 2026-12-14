// Copyright (c) 2026-present Harbur Cloud Solutions S.L.
// Licensed under the Kubernetic Enterprise Edition (EE) License: see ee/LICENSE.

package remote

import (
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/adapters/kube"
	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// fakeHub holds Clusters, listed and got as app.ClusterAPI does.
type fakeHub struct {
	app.ClusterAPI
	mu       sync.Mutex
	clusters []domain.Object
	lists    int
	listErr  error
	getErr   error
}

func cluster(name, created string, spec map[string]any) domain.Object {
	if spec == nil {
		spec = map[string]any{"server": "https://" + name + ".example.com"}
	}
	return domain.Object{"metadata": map[string]any{"name": name, "creationTimestamp": created}, "spec": spec}
}

func (h *fakeHub) set(cs ...domain.Object) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clusters = cs
}

func (h *fakeHub) List(context.Context, domain.ListQuery) (domain.ObjectList, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.lists++
	if h.listErr != nil {
		return domain.ObjectList{}, h.listErr
	}
	return domain.ObjectList{Items: slices.Clone(h.clusters)}, nil
}

func (h *fakeHub) Get(_ context.Context, ref domain.ObjectRef) (domain.Object, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.getErr != nil {
		return nil, h.getErr
	}
	for _, c := range h.clusters {
		if c.Name() == ref.Name {
			return c, nil
		}
	}
	return nil, domain.NotFound("clusters %q not found", ref.Name)
}

// clock is a time that moves only when told.
type clock struct{ t time.Time }

func (c *clock) now() time.Time          { return c.t }
func (c *clock) advance(d time.Duration) { c.t = c.t.Add(d) }
func newRemote(h *fakeHub) (*Remote, *clock) {
	c := &clock{t: time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)}
	r := New("hub", h)
	r.now = c.now
	return r, c
}

func TestOrderIsTheHubThenOldestFirst(t *testing.T) {
	got := Order("hub", []domain.Object{
		cluster("prod", "2026-03-01T00:00:00Z", nil),
		cluster("hub", "2026-06-01T00:00:00Z", nil),
		cluster("dev", "2026-01-01T00:00:00Z", nil),
		cluster("b-staging", "2026-02-01T00:00:00Z", nil),
		cluster("a-staging", "2026-02-01T00:00:00Z", nil),
	})
	want := []string{"hub", "dev", "a-staging", "b-staging", "prod"}
	if !slices.Equal(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	// The hub counts whether or not its own Cluster is registered yet.
	if got := Order("hub", nil); !slices.Equal(got, []string{"hub"}) {
		t.Fatalf("no Clusters: %v", got)
	}
}

func TestTheFreeAllowanceIsTheHubAndOneMore(t *testing.T) {
	h := &fakeHub{}
	h.set(
		cluster("hub", "2026-01-01T00:00:00Z", nil),
		cluster("staging", "2026-02-01T00:00:00Z", nil),
	)
	r, _ := newRemote(h)
	ctx := context.Background()

	// Within the allowance: the hub and the one more.
	for _, c := range []string{"hub", "staging"} {
		if err := r.Admits(ctx, c); err != nil {
			t.Fatalf("%s within the allowance: %v", c, err)
		}
	}
	if l, err := r.License(ctx); err != nil || l != (domain.License{Free: true, Clusters: domain.ClusterAllowance{Limit: 2, Registered: 2}}) {
		t.Fatalf("license at the limit: %+v, %v", l, err)
	}
	cfg, err := r.Endpoint(ctx, h, "staging")
	if err != nil || cfg.Host != "https://staging.example.com" {
		t.Fatalf("staging's endpoint: %+v, %v", cfg, err)
	}

	// Past it: a third is registered, and refused with a way to get more.
	// The two reached before stay reached: the oldest come first.
	h.set(
		cluster("hub", "2026-01-01T00:00:00Z", nil),
		cluster("staging", "2026-02-01T00:00:00Z", nil),
		cluster("prod", "2026-03-01T00:00:00Z", nil),
	)
	_, err = r.Endpoint(ctx, h, "prod")
	e := domain.AsError(err)
	if e.Status != 403 || e.Reason != domain.ReasonClusterLimitExceeded || !strings.Contains(e.Message, ContactURL) || !strings.Contains(e.Message, "3 are registered") {
		t.Fatalf("past the allowance: %+v", e)
	}
	for _, c := range []string{"hub", "staging"} {
		if err := r.Admits(ctx, c); err != nil {
			t.Fatalf("%s, reached before, after a third: %v", c, err)
		}
	}
	if l, _ := r.License(ctx); l.Clusters.Registered != 3 {
		t.Fatalf("license past the limit: %+v", l)
	}
}

func TestTheHubCountsBeforeItsClusterIsRegistered(t *testing.T) {
	h := &fakeHub{}
	h.set(
		cluster("dev", "2026-01-01T00:00:00Z", nil),
		cluster("prod", "2026-02-01T00:00:00Z", nil),
	)
	r, _ := newRemote(h)
	if err := r.Admits(context.Background(), "dev"); err != nil {
		t.Fatalf("dev: %v", err)
	}
	if err := r.Admits(context.Background(), "prod"); domain.AsError(err).Reason != domain.ReasonClusterLimitExceeded {
		t.Fatalf("prod, a third with the hub: %v", err)
	}
}

func TestDeletingAClusterFreesItsPlace(t *testing.T) {
	h := &fakeHub{}
	h.set(
		cluster("staging", "2026-02-01T00:00:00Z", nil),
		cluster("prod", "2026-03-01T00:00:00Z", nil),
	)
	r, c := newRemote(h)
	ctx := context.Background()
	if err := r.Admits(ctx, "prod"); domain.AsError(err).Reason != domain.ReasonClusterLimitExceeded {
		t.Fatalf("prod before: %v", err)
	}
	h.set(cluster("prod", "2026-03-01T00:00:00Z", nil))
	// The count is kept a while…
	if err := r.Admits(ctx, "prod"); err == nil {
		t.Fatal("recounted at once")
	}
	// …then taken again: staging is gone, and prod is reached in its place.
	c.advance(recount)
	if err := r.Admits(ctx, "staging"); domain.StatusOf(err) != 404 {
		t.Fatalf("a deleted cluster: %v", err)
	}
	if err := r.Admits(ctx, "prod"); err != nil {
		t.Fatalf("prod after staging is deleted: %v", err)
	}
}

func TestAClusterJustRegisteredIsCountedAtOnce(t *testing.T) {
	h := &fakeHub{}
	r, c := newRemote(h)
	ctx := context.Background()
	if err := r.Admits(ctx, "hub"); err != nil {
		t.Fatal(err)
	}
	// The caller reads it, so the count is taken again, however recent.
	h.set(cluster("staging", "2026-02-01T00:00:00Z", nil))
	if _, err := r.Endpoint(ctx, h, "staging"); err != nil {
		t.Fatalf("a cluster registered just now: %v", err)
	}
	if h.lists != 2 {
		t.Fatalf("listed %d times, want 2", h.lists)
	}
	// One it knows isn't recounted before its time.
	c.advance(recount / 2)
	_ = r.Admits(ctx, "staging")
	if h.lists != 2 {
		t.Fatalf("recounted for a known cluster: %d lists", h.lists)
	}
	// One it doesn't know, asked by a kept client, no more than each recountUnknown.
	_ = r.Admits(ctx, "gone")
	_ = r.Admits(ctx, "gone")
	if h.lists != 3 {
		t.Fatalf("recounts for an unknown cluster: %d lists, want 3", h.lists)
	}
}

func TestAFailedCountKeepsTheLast(t *testing.T) {
	h := &fakeHub{listErr: errors.New("connection refused")}
	r, c := newRemote(h)
	ctx := context.Background()
	if err := r.Admits(ctx, "hub"); domain.StatusOf(err) != 503 {
		t.Fatalf("never counted: %v", err)
	}
	h.listErr = nil
	h.set(cluster("staging", "2026-02-01T00:00:00Z", nil))
	if err := r.Admits(ctx, "staging"); err != nil {
		t.Fatal(err)
	}
	h.listErr = errors.New("connection refused")
	c.advance(recount)
	if err := r.Admits(ctx, "staging"); err != nil {
		t.Fatalf("a failed recount: %v", err)
	}
	// Before installing, the hub serves no Clusters: the hub alone.
	h.listErr = domain.NotFound("the server could not find the requested resource")
	c.advance(recount)
	if l, err := r.License(ctx); err != nil || l.Clusters.Registered != 1 {
		t.Fatalf("not installed: %+v, %v", l, err)
	}
}

func TestTheCallersRBACAnswersFirst(t *testing.T) {
	h := &fakeHub{}
	h.set(
		cluster("staging", "2026-02-01T00:00:00Z", nil),
		cluster("prod", "2026-03-01T00:00:00Z", nil),
	)
	r, _ := newRemote(h)
	caller := &fakeHub{getErr: domain.Forbidden("clusters %q is forbidden", "prod")}
	if _, err := r.Endpoint(context.Background(), caller, "prod"); domain.AsError(err).Reason != "Forbidden" {
		t.Fatalf("a caller who may not get it: %v", err)
	}
	if h.lists != 0 {
		t.Fatal("counted for a caller RBAC refused")
	}
	if _, err := r.Endpoint(context.Background(), h, "nope"); domain.StatusOf(err) != 404 {
		t.Fatalf("an unknown cluster: %v", err)
	}
}

func TestEndpointReadsTheCluster(t *testing.T) {
	ca := "-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----\n"
	tests := []struct {
		name   string
		spec   map[string]any
		status int
		host   string
		caData string
	}{
		{"server and CA", map[string]any{"server": "https://prod:6443", "caData": base64.StdEncoding.EncodeToString([]byte(ca))}, 0, "https://prod:6443", ca},
		{"system roots", map[string]any{"server": "https://prod:6443", "access": map[string]any{"mode": "oidc"}}, 0, "https://prod:6443", ""},
		{"agent mode", map[string]any{"server": "https://prod:6443", "access": map[string]any{"mode": "agent"}}, 503, "", ""},
		{"no server", map[string]any{}, 503, "", ""},
		{"CA not base64", map[string]any{"server": "https://prod:6443", "caData": "%%%"}, 503, "", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := &fakeHub{}
			h.set(cluster("prod", "2026-02-01T00:00:00Z", tt.spec))
			r, _ := newRemote(h)
			cfg, err := r.Endpoint(context.Background(), h, "prod")
			if domain.StatusOf(err) != tt.status {
				t.Fatalf("status %d (%v), want %d", domain.StatusOf(err), err, tt.status)
			}
			if err == nil && (cfg.Host != tt.host || string(cfg.CAData) != tt.caData || cfg.BearerToken != "") {
				t.Fatalf("config %+v", cfg)
			}
		})
	}
}

// End to end, through the core's clusters: a user's token reaches the one
// more cluster, and the cluster past it isn't dialed at all.
func TestOIDCClustersWithTheAllowance(t *testing.T) {
	var dialed atomic.Value
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		dialed.Store(r.Host + " " + r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path != "/version" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"Forbidden","code":403}`))
			return
		}
		_, _ = w.Write([]byte(`{"gitVersion":"v1.33.0"}`))
	}))
	t.Cleanup(other.Close)
	clusterJSON := func(name, created string) string {
		return `{"apiVersion":"portal.kubernetic.com/v1alpha1","kind":"Cluster","metadata":{"name":"` + name + `","creationTimestamp":"` + created + `"},"spec":{"server":"` + other.URL + `"}}`
	}
	hubSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		const clusters = "/apis/portal.kubernetic.com/v1alpha1/clusters"
		switch r.URL.Path {
		case clusters:
			_, _ = w.Write([]byte(`{"apiVersion":"portal.kubernetic.com/v1alpha1","kind":"ClusterList","metadata":{},"items":[` +
				clusterJSON("staging", "2026-02-01T00:00:00Z") + "," + clusterJSON("prod", "2026-03-01T00:00:00Z") + `]}`))
		case clusters + "/staging":
			_, _ = w.Write([]byte(clusterJSON("staging", "2026-02-01T00:00:00Z")))
		case clusters + "/prod":
			_, _ = w.Write([]byte(clusterJSON("prod", "2026-03-01T00:00:00Z")))
		case "/apis":
			_, _ = w.Write([]byte(`{"kind":"APIGroupList","groups":[{"name":"portal.kubernetic.com","versions":[{"groupVersion":"portal.kubernetic.com/v1alpha1","version":"v1alpha1"}],"preferredVersion":{"groupVersion":"portal.kubernetic.com/v1alpha1","version":"v1alpha1"}}]}`))
		case "/api":
			_, _ = w.Write([]byte(`{"kind":"APIVersions","versions":["v1"]}`))
		case "/apis/portal.kubernetic.com/v1alpha1":
			_, _ = w.Write([]byte(`{"kind":"APIResourceList","groupVersion":"portal.kubernetic.com/v1alpha1","resources":[{"name":"clusters","kind":"Cluster","namespaced":false,"verbs":["get","list"]}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"NotFound","code":404}`))
		}
	}))
	t.Cleanup(hubSrv.Close)
	inCluster := &rest.Config{Host: hubSrv.URL, BearerToken: "service-account"}
	limits := kube.Limits{QPS: 50, Burst: 100}
	counter, err := kube.NewCluster("hub", inCluster, limits)
	if err != nil {
		t.Fatal(err)
	}
	users := kube.NewOIDCClusters("hub", inCluster, limits, New("hub", counter))
	ctx := app.WithCaller(context.Background(), app.Caller{ID: "s1", Credential: token("user-token")})

	c, err := users.Client(ctx, "staging")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.Probe(ctx); err != nil {
		t.Fatal(err)
	}
	if got, _ := dialed.Load().(string); !strings.HasSuffix(got, " Bearer user-token") {
		t.Fatalf("staging got %q", got)
	}
	dialed.Store("")
	if _, err := users.Client(ctx, "prod"); domain.AsError(err).Reason != domain.ReasonClusterLimitExceeded {
		t.Fatalf("prod: %v", err)
	}
	if got := dialed.Load(); got != "" {
		t.Fatalf("prod was dialed: %q", got)
	}
	if l, err := users.License(ctx); err != nil || l.Clusters != (domain.ClusterAllowance{Limit: 2, Registered: 3}) {
		t.Fatalf("license: %+v, %v", l, err)
	}
}

type token string

func (t token) BearerToken(context.Context) (string, error) { return string(t), nil }
func (t token) RefreshToken() string                        { return "" }
