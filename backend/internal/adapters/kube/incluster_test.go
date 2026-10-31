package kube

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

type staticCred struct {
	token string
	err   error
}

func (c staticCred) BearerToken(context.Context) (string, error) { return c.token, c.err }
func (c staticCred) RefreshToken() string                        { return "" }

// A fake hub: /version answers, and the Cluster prod-eu points at remote.
func fakeAPIServer(t *testing.T, seen *atomic.Value, clusterJSON string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen.Store(r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/version":
			_, _ = w.Write([]byte(`{"gitVersion":"v1.33.0"}`))
		case "/api":
			_, _ = w.Write([]byte(`{"kind":"APIVersions","versions":["v1"]}`))
		case "/api/v1":
			_, _ = w.Write([]byte(`{"kind":"APIResourceList","groupVersion":"v1","resources":[{"name":"nodes","kind":"Node","namespaced":false,"verbs":["list"]},{"name":"pods","kind":"Pod","namespaced":true,"verbs":["list"]}]}`))
		case "/apis":
			_, _ = w.Write([]byte(`{"kind":"APIGroupList","groups":[{"name":"portal.kubernetic.com","versions":[{"groupVersion":"portal.kubernetic.com/v1alpha1","version":"v1alpha1"}],"preferredVersion":{"groupVersion":"portal.kubernetic.com/v1alpha1","version":"v1alpha1"}}]}`))
		case "/apis/portal.kubernetic.com/v1alpha1":
			_, _ = w.Write([]byte(`{"kind":"APIResourceList","groupVersion":"portal.kubernetic.com/v1alpha1","resources":[{"name":"clusters","kind":"Cluster","namespaced":false,"verbs":["get","list"]}]}`))
		case "/api/v1/nodes":
			_, _ = w.Write([]byte(`{"kind":"NodeList","apiVersion":"v1","metadata":{},"items":[]}`))
		case "/api/v1/pods":
			_, _ = w.Write([]byte(`{"kind":"PodList","apiVersion":"v1","metadata":{},"items":[]}`))
		case "/apis/portal.kubernetic.com/v1alpha1/clusters/prod-eu":
			_, _ = w.Write([]byte(clusterJSON))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"NotFound","code":404}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestOIDCClustersSendTheCallersToken(t *testing.T) {
	var hubSeen, remoteSeen atomic.Value
	remote := fakeAPIServer(t, &remoteSeen, "")
	hub := fakeAPIServer(t, &hubSeen, `{"apiVersion":"portal.kubernetic.com/v1alpha1","kind":"Cluster","metadata":{"name":"prod-eu"},"spec":{"server":"`+remote.URL+`"}}`)
	// The pod's own ServiceAccount token must never reach a cluster for a user.
	o := NewOIDCClusters("hub", &rest.Config{Host: hub.URL, BearerToken: "service-account"}, Limits{QPS: 50, Burst: 100})

	if _, err := o.Client(context.Background(), "hub"); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("no caller: %v", err)
	}

	ctx := app.WithCaller(context.Background(), app.Caller{ID: "s1", Credential: staticCred{token: "user-token"}})
	for _, cluster := range []string{"hub", "prod-eu"} {
		c, err := o.Client(ctx, cluster)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := c.Probe(ctx); err != nil {
			t.Fatalf("%s: %v", cluster, err)
		}
	}
	if got := hubSeen.Load(); got != "Bearer user-token" {
		t.Fatalf("hub got Authorization %q", got)
	}
	if got := remoteSeen.Load(); got != "Bearer user-token" {
		t.Fatalf("remote got Authorization %q", got)
	}

	if _, err := o.Client(ctx, "nope"); domain.StatusOf(err) != 404 {
		t.Fatalf("unknown cluster: %v", err)
	}

	o.Forget("s1")
	if len(o.clients) != 0 {
		t.Fatalf("clients kept after Forget: %v", o.clients)
	}
}

func TestOIDCClustersRevokedToken(t *testing.T) {
	var seen atomic.Value
	hub := fakeAPIServer(t, &seen, "")
	o := NewOIDCClusters("hub", &rest.Config{Host: hub.URL}, Limits{QPS: 50, Burst: 100})
	ctx := app.WithCaller(context.Background(), app.Caller{ID: "s1", Credential: staticCred{err: errors.New("invalid_grant")}})
	c, err := o.Client(ctx, "hub")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.Probe(ctx); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("revoked token: %v", err)
	}
}

func TestServiceAccountClustersProbeOthersAnonymously(t *testing.T) {
	var hubSeen, remoteSeen atomic.Value
	remote := fakeAPIServer(t, &remoteSeen, "")
	hub := fakeAPIServer(t, &hubSeen, `{"apiVersion":"portal.kubernetic.com/v1alpha1","kind":"Cluster","metadata":{"name":"prod-eu"},"spec":{"server":"`+remote.URL+`"}}`)
	s := NewServiceAccountClusters("hub", &rest.Config{Host: hub.URL, BearerToken: "service-account"}, Limits{QPS: 50, Burst: 100})
	ctx := context.Background()

	c, err := s.Client(ctx, "prod-eu")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.Probe(ctx); err != nil {
		t.Fatal(err)
	}
	if got := hubSeen.Load(); got != "Bearer service-account" {
		t.Fatalf("hub got Authorization %q", got)
	}
	if got := remoteSeen.Load(); got != "" {
		t.Fatalf("the ServiceAccount's token reached another cluster: %q", got)
	}
}

func TestEndpointsRefuseOtherAccessModes(t *testing.T) {
	var seen atomic.Value
	hub := fakeAPIServer(t, &seen, `{"apiVersion":"portal.kubernetic.com/v1alpha1","kind":"Cluster","metadata":{"name":"prod-eu"},"spec":{"server":"https://x","access":{"mode":"agent"}}}`)
	s := NewServiceAccountClusters("hub", &rest.Config{Host: hub.URL}, Limits{QPS: 50, Burst: 100})
	if _, err := s.Client(context.Background(), "prod-eu"); domain.StatusOf(err) != 503 {
		t.Fatalf("agent mode: %v", err)
	}
}
