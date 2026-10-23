package kube

import (
	"context"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// routeServer is a Route's host behind a router with its own CA, as
// OpenShift's is, answering as kube-rbac-proxy would: the token, or a 401.
func routeServer(t *testing.T) (*httptest.Server, domain.RouteRef) {
	t.Helper()
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.TLS != nil && len(r.TLS.PeerCertificates) > 0:
			t.Errorf("a client certificate was sent to the Route")
		case r.URL.Path == "/oauth":
			http.Redirect(w, r, "/sign-in", http.StatusFound)
		case r.Header.Get("Authorization") == "Bearer user-token" && r.URL.Path == "/api/v1/query_range" && r.URL.Query().Get("query") == "up":
			_, _ = w.Write([]byte(`{"status":"success","data":{}}`))
		case r.Header.Get("Authorization") == "Bearer other-token":
			http.Error(w, "Forbidden (user=developer, verb=get, resource=prometheuses, subresource=api)", http.StatusForbidden)
		default:
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
		}
	}))
	t.Cleanup(srv.Close)
	u, _ := url.Parse(srv.URL)
	ca := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw})
	return srv, domain.RouteRef{Namespace: "openshift-monitoring", Name: "thanos-querier", Host: u.Host, CAData: ca}
}

func TestRouteGet(t *testing.T) {
	_, route := routeServer(t)
	// The API server's own TLS settings are the API server's: a name the router's certificate doesn't have would fail.
	apiServer := rest.TLSClientConfig{ServerName: "api.cluster.internal"}
	tests := []struct {
		name   string
		token  string
		route  domain.RouteRef
		path   string
		status int
	}{
		{"the user's token", "user-token", route, "/api/v1/query_range", 0},
		{"no token", "", route, "/api/v1/query_range", 401},
		{"a user the querier refuses", "other-token", route, "/api/v1/query_range", 403},
		{"a sign-in redirect, not followed", "user-token", route, "/oauth", 401},
		{"a router whose CA isn't trusted", "user-token", domain.RouteRef{Namespace: route.Namespace, Name: route.Name, Host: route.Host}, "/api/v1/query_range", 503},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c, err := NewCluster("ocp", &rest.Config{Host: "https://api.example.com:6443", BearerToken: tt.token, TLSClientConfig: apiServer}, Limits{QPS: 10, Burst: 10})
			if err != nil {
				t.Fatal(err)
			}
			got, err := c.RouteGet(context.Background(), tt.route, tt.path, map[string]string{"query": "up"})
			if tt.status != 0 {
				if domain.StatusOf(err) != tt.status {
					t.Fatalf("got %v, want a %d", err, tt.status)
				}
				return
			}
			if err != nil || string(got) != `{"status":"success","data":{}}` {
				t.Fatalf("got %s, %v", got, err)
			}
		})
	}
}

// oidc mode's clusters carry the user's token in a wrapper (bearerFrom), not the config: the Route gets it too.
func TestRouteGetWithTheUsersWrappedToken(t *testing.T) {
	_, route := routeServer(t)
	cfg := &rest.Config{Host: "https://api.example.com:6443", WrapTransport: func(rt http.RoundTripper) http.RoundTripper {
		return roundTripper(func(r *http.Request) (*http.Response, error) {
			r = r.Clone(r.Context())
			r.Header.Set("Authorization", "Bearer user-token")
			return rt.RoundTrip(r)
		})
	}}
	c, err := NewCluster("ocp", cfg, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.RouteGet(context.Background(), route, "/api/v1/query_range", map[string]string{"query": "up"}); err != nil {
		t.Fatal(err)
	}
}

func TestRouteGetForbiddenSaysWhy(t *testing.T) {
	_, route := routeServer(t)
	c, err := NewCluster("ocp", &rest.Config{Host: "https://api.example.com:6443", BearerToken: "other-token"}, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.RouteGet(context.Background(), route, "/api/v1/query", nil)
	if e := domain.AsError(err); e == nil || e.Message != "Forbidden (user=developer, verb=get, resource=prometheuses, subresource=api)" {
		t.Fatalf("got %v, want the querier's own reason", err)
	}
}
