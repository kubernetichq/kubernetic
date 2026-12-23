package kube

import (
	"context"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"k8s.io/client-go/rest"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// silentCluster is a cluster that answers all but discovery (/api and /apis),
// which hangs until answer is called. asked counts its discovery requests.
func silentCluster(t *testing.T) (c *Cluster, asked *atomic.Int32, answer func()) {
	t.Helper()
	asked = &atomic.Int32{}
	silent := make(chan struct{})
	answer = sync.OnceFunc(func() { close(silent) })
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		body := `{"kind":"List","apiVersion":"v1","metadata":{"resourceVersion":"1"},"items":[]}`
		switch r.URL.Path {
		case "/version":
			body = `{"gitVersion":"v1.36.0"}`
		case "/api", "/apis":
			asked.Add(1)
			select {
			case <-silent:
			case <-r.Context().Done():
				return
			}
			body = `{"kind":"APIVersions","versions":["v1"]}`
			if r.URL.Path == "/apis" {
				body = `{"kind":"APIGroupList","apiVersion":"v1","groups":[]}`
			}
		case "/api/v1":
			body = `{"kind":"APIResourceList","groupVersion":"v1","resources":[{"name":"configmaps","kind":"ConfigMap","namespaced":true,"verbs":["list"]}]}`
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(s.Close)
	t.Cleanup(answer) // before Close, which waits for every request
	c, err := NewCluster("silent", &rest.Config{Host: s.URL, BearerToken: "token", TLSClientConfig: rest.TLSClientConfig{
		CAData: pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: s.Certificate().Raw}),
	}}, Limits{QPS: 50, Burst: 100})
	if err != nil {
		t.Fatal(err)
	}
	return c, asked, answer
}

// endsWith fails the test unless f returns soon after its context is done.
func endsWith(t *testing.T, f func(ctx context.Context) error) error {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- f(ctx) }()
	select {
	case err := <-done:
		return err
	case <-time.After(5 * time.Second):
		t.Fatal("still waiting 5s on, with a context of 200ms")
		return nil
	}
}

var configMaps = domain.ListQuery{TypeRef: domain.TypeRef{Version: "v1", Resource: "configmaps"}}

func TestListEndsWithItsContextWhenDiscoveryHangs(t *testing.T) {
	c, asked, answer := silentCluster(t)
	list := func(ctx context.Context) error { _, err := c.List(ctx, configMaps); return err }
	for range 3 {
		if err := endsWith(t, list); err == nil || !strings.Contains(err.Error(), "did not answer") {
			t.Errorf("err = %v, want that the cluster did not answer", err)
		}
	}
	// Those that gave up left one request behind, not one each.
	if n := asked.Load(); n != 1 {
		t.Errorf("%d discovery requests, want 1", n)
	}
	answer()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	if err := list(ctx); err != nil {
		t.Errorf("once the cluster answers: %v", err)
	}
}

func TestDiscoveryEndsWithItsContext(t *testing.T) {
	c, _, _ := silentCluster(t)
	if err := endsWith(t, func(ctx context.Context) error { _, err := c.Discovery(ctx); return err }); err == nil {
		t.Error("no error from a cluster whose discovery hangs")
	}
}

// The status controller waits for every cluster's probe before the next pass.
func TestProbeEndsWithItsContextWhenDiscoveryHangs(t *testing.T) {
	c, _, _ := silentCluster(t)
	var p domain.ClusterProbe
	if err := endsWith(t, func(ctx context.Context) (err error) { p, err = c.Probe(ctx); return err }); err != nil {
		t.Fatal(err)
	}
	if p.Version != "v1.36.0" || p.ResourceTypes != nil {
		t.Errorf("probe = %+v, want the version, and no resource types", p)
	}
}
