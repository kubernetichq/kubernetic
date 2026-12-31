package kube

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/discovery/cached/memory"
	kubefake "k8s.io/client-go/kubernetes/fake"
	"k8s.io/client-go/rest"
	ktesting "k8s.io/client-go/testing"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

func TestResourceTypesLeavesOutCoreGroups(t *testing.T) {
	typed := kubefake.NewSimpleClientset()
	typed.Resources = []*metav1.APIResourceList{
		{GroupVersion: "v1", APIResources: []metav1.APIResource{{Name: "pods"}, {Name: "pods/log"}}},
		{GroupVersion: "apps/v1", APIResources: []metav1.APIResource{{Name: "deployments"}}},
		{GroupVersion: "argoproj.io/v1alpha1", APIResources: []metav1.APIResource{{Name: "applications"}, {Name: "applications/status"}, {Name: "appprojects"}}},
		{GroupVersion: "networking.k8s.io/v1", APIResources: []metav1.APIResource{{Name: "ingresses"}}},
	}
	c := &Cluster{name: "test", typed: typed, discovery: memory.NewMemCacheClient(typed.Discovery())}

	want := []string{"applications.argoproj.io", "appprojects.argoproj.io", "ingresses.networking.k8s.io"}
	if got := c.resourceTypes(t.Context()); !slices.Equal(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestNodeReady(t *testing.T) {
	ready := node(true)
	if !nodeReady(ready) {
		t.Fatalf("got not ready for a Ready node")
	}
	if nodeReady(node(false)) {
		t.Fatalf("got ready for a NotReady node")
	}
	if nodeReady(nodeWithNoConditions()) {
		t.Fatalf("a node with no conditions at all should not be ready")
	}
}

func TestPatchStatus(t *testing.T) {
	c, _, dyn := objectsTestCluster(t, deploymentsResources())
	ctx := context.Background()
	if _, err := c.Create(ctx, domain.Object{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": map[string]any{"name": "web", "namespace": "prod"}}); err != nil {
		t.Fatal(err)
	}
	ref := domain.ObjectRef{TypeRef: domain.TypeRef{Group: "apps", Version: "v1", Resource: "deployments"}, Namespace: "prod", Name: "web"}

	if _, err := c.PatchStatus(ctx, ref, map[string]any{"readyReplicas": 3}); err != nil {
		t.Fatalf("PatchStatus: %v", err)
	}
	got, err := c.Get(ctx, ref)
	if err != nil {
		t.Fatal(err)
	}
	if rr, _ := got.Lookup("status", "readyReplicas").(int64); rr != 3 {
		t.Fatalf("status.readyReplicas = %v, want 3 (got %+v)", got.Lookup("status", "readyReplicas"), got)
	}

	dyn.PrependReactor("patch", "deployments", func(a ktesting.Action) (bool, runtime.Object, error) {
		if a.GetSubresource() == "status" {
			return true, nil, apierrors.NewNotFound(schema.GroupResource{Group: "apps", Resource: "deployments"}, "web")
		}
		return false, nil, nil
	})
	if _, err := c.PatchStatus(ctx, ref, map[string]any{"readyReplicas": 5}); err != nil {
		t.Fatalf("PatchStatus falling back to a plain patch: %v", err)
	}
	got, err = c.Get(ctx, ref)
	if err != nil {
		t.Fatal(err)
	}
	if rr, _ := got.Lookup("status", "readyReplicas").(int64); rr != 5 {
		t.Fatalf("after fallback, status.readyReplicas = %v, want 5", got.Lookup("status", "readyReplicas"))
	}
}

func TestPatchStatusIsNotJSON(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	ref := domain.ObjectRef{TypeRef: domain.TypeRef{Group: "apps", Version: "v1", Resource: "deployments"}, Namespace: "prod", Name: "web"}
	_, err := c.PatchStatus(context.Background(), ref, map[string]any{"bad": func() {}})
	if domain.StatusOf(err) != 400 {
		t.Fatalf("got %v", err)
	}
}

func TestPatchStatusUnknownType(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	ref := domain.ObjectRef{TypeRef: domain.TypeRef{Group: "widgets.example.com", Version: "v1", Resource: "widgets"}, Name: "w"}
	_, err := c.PatchStatus(context.Background(), ref, map[string]any{})
	if domain.StatusOf(err) != 404 {
		t.Fatalf("got %v", err)
	}
}

func TestProxyGet(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.URL.Path, "/services/") {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	}))
	defer srv.Close()
	c, err := NewCluster("test", &rest.Config{Host: srv.URL}, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	svc := domain.ServiceRef{Namespace: "monitoring", Name: "prometheus", Port: "web", Scheme: "http"}
	got, err := c.ProxyGet(context.Background(), svc, "/api/v1/status", map[string]string{"q": "1"})
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != `{"status":"ok"}` {
		t.Fatalf("got %q", got)
	}
}

func TestProxyGetError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer srv.Close()
	c, err := NewCluster("test", &rest.Config{Host: srv.URL}, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	svc := domain.ServiceRef{Namespace: "monitoring", Name: "prometheus", Port: "web", Scheme: "http"}
	_, err = c.ProxyGet(context.Background(), svc, "/api/v1/status", nil)
	if domain.StatusOf(err) == 0 {
		t.Fatalf("want an error")
	}
}

// probeServer answers exactly what Probe and resourceTypes need, with counts
// and forbidden-ness of nodes/pods tunable per test.
func probeServer(t *testing.T, nodesStatus, podsStatus int) *httptest.Server {
	t.Helper()
	forbidden := func(w http.ResponseWriter) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"Forbidden","code":403}`))
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/version":
			_, _ = w.Write([]byte(`{"gitVersion":"v1.33.0"}`))
		case "/api":
			_, _ = w.Write([]byte(`{"kind":"APIVersions","versions":["v1"]}`))
		case "/api/v1":
			_, _ = w.Write([]byte(`{"kind":"APIResourceList","groupVersion":"v1","resources":[]}`))
		case "/apis":
			_, _ = w.Write([]byte(`{"kind":"APIGroupList","groups":[]}`))
		case "/api/v1/nodes":
			if nodesStatus == http.StatusForbidden {
				forbidden(w)
				return
			}
			_, _ = w.Write([]byte(`{"kind":"NodeList","apiVersion":"v1","metadata":{},"items":[
				{"metadata":{"name":"n1"},"status":{"conditions":[{"type":"Ready","status":"True"}]}},
				{"metadata":{"name":"n2"},"status":{"conditions":[{"type":"Ready","status":"False"}]}}
			]}`))
		case "/api/v1/pods":
			if podsStatus == http.StatusForbidden {
				forbidden(w)
				return
			}
			_, _ = w.Write([]byte(`{"kind":"PodList","apiVersion":"v1","metadata":{"remainingItemCount":5},"items":[{"metadata":{"name":"p1"}}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"NotFound","code":404}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestProbeSuccess(t *testing.T) {
	srv := probeServer(t, http.StatusOK, http.StatusOK)
	c, err := NewCluster("test", &rest.Config{Host: srv.URL}, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	p, err := c.Probe(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if p.Version != "v1.33.0" {
		t.Fatalf("Version = %q", p.Version)
	}
	if p.Nodes == nil || *p.Nodes != 2 || p.NotReadyNodes == nil || *p.NotReadyNodes != 1 {
		t.Fatalf("Nodes/NotReadyNodes = %v/%v", p.Nodes, p.NotReadyNodes)
	}
	// One item plus a remaining count of 5.
	if p.Pods == nil || *p.Pods != 6 {
		t.Fatalf("Pods = %v", p.Pods)
	}
	if p.ResourceTypes == nil {
		t.Fatalf("ResourceTypes should not be nil when discovery succeeds")
	}
}

func TestProbeForbiddenListsAreBestEffort(t *testing.T) {
	srv := probeServer(t, http.StatusForbidden, http.StatusForbidden)
	c, err := NewCluster("test", &rest.Config{Host: srv.URL}, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	p, err := c.Probe(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if p.Nodes != nil || p.NotReadyNodes != nil || p.Pods != nil {
		t.Fatalf("got %+v, want nil counts when forbidden", p)
	}
}

func TestProbeBadVersionJSON(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`not json`))
	}))
	defer srv.Close()
	c, err := NewCluster("test", &rest.Config{Host: srv.URL}, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.Probe(context.Background())
	e := domain.AsError(err)
	if e.Status != 503 || !strings.Contains(e.Message, "answered /version with") {
		t.Fatalf("got %+v", e)
	}
}

func TestProbeUnreachable(t *testing.T) {
	c, err := NewCluster("test", &rest.Config{Host: "https://127.0.0.1:1"}, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, err = c.Probe(ctx)
	if domain.StatusOf(err) != 503 {
		t.Fatalf("got %v", err)
	}
}

func node(ready bool) corev1.Node {
	status := corev1.ConditionFalse
	if ready {
		status = corev1.ConditionTrue
	}
	return corev1.Node{Status: corev1.NodeStatus{Conditions: []corev1.NodeCondition{{Type: corev1.NodeReady, Status: status}}}}
}

func nodeWithNoConditions() corev1.Node { return corev1.Node{} }
