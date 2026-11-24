package kube

import (
	"context"
	"slices"
	"testing"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/discovery/cached/memory"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	kubefake "k8s.io/client-go/kubernetes/fake"
	"k8s.io/client-go/restmapper"
	ktesting "k8s.io/client-go/testing"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

var deploymentsGVR = schema.GroupVersionResource{Group: "apps", Version: "v1", Resource: "deployments"}

// testCluster serves deployments, and answers every watch with w, recording what it was asked.
func testCluster(w watch.Interface, asked *ktesting.WatchActionImpl) *Cluster {
	typed := kubefake.NewSimpleClientset()
	typed.Resources = []*metav1.APIResourceList{{GroupVersion: "apps/v1", APIResources: []metav1.APIResource{
		{Name: "deployments", Kind: "Deployment", Namespaced: true, Verbs: []string{"get", "list", "watch"}},
	}}}
	disc := memory.NewMemCacheClient(typed.Discovery())
	dyn := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{deploymentsGVR: "DeploymentList"})
	dyn.PrependWatchReactor("*", func(a ktesting.Action) (bool, watch.Interface, error) {
		*asked = a.(ktesting.WatchActionImpl)
		return true, w, nil
	})
	return &Cluster{name: "test", dynamic: dyn, typed: typed, discovery: disc, mapper: restmapper.NewDeferredDiscoveryRESTMapper(disc)}
}

func deployment(name, rv string) *unstructured.Unstructured {
	u := &unstructured.Unstructured{Object: map[string]any{"metadata": map[string]any{"name": name, "namespace": "a", "resourceVersion": rv}}}
	return u
}

func TestWatchTranslatesEvents(t *testing.T) {
	fw := watch.NewFakeWithChanSize(10, false)
	var asked ktesting.WatchActionImpl
	c := testCluster(fw, &asked)

	fw.Add(deployment("web", "43"))
	fw.Action(watch.Bookmark, deployment("", "50"))
	fw.Modify(deployment("web", "51"))
	fw.Delete(deployment("web", "52"))
	fw.Stop() // The API server closes the stream: Watch returns nil, to be resumed.

	var got []string
	q := domain.ListQuery{TypeRef: domain.TypeRef{Cluster: "test", Group: "apps", Version: "v1", Resource: "deployments"}, Namespace: "a"}
	err := c.Watch(context.Background(), q, "web", "42", func(e domain.WatchEvent) {
		s := e.Type + " " + e.ResourceVersion
		if e.Object != nil {
			s += " " + e.Object.Kind() + "/" + e.Object.Name()
		}
		got = append(got, s)
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"ADDED  Deployment/web", "BOOKMARK 50", "MODIFIED  Deployment/web", "DELETED  Deployment/web"}
	if !slices.Equal(got, want) {
		t.Fatalf("events %q, want %q", got, want)
	}
	if asked.WatchRestrictions.ResourceVersion != "42" || asked.WatchRestrictions.Fields.String() != "metadata.name=web" || asked.Namespace != "a" {
		t.Fatalf("watched %+v", asked.WatchRestrictions)
	}
}

func TestWatchFailsWithTheStatusItStreams(t *testing.T) {
	fw := watch.NewFakeWithChanSize(1, false)
	var asked ktesting.WatchActionImpl
	c := testCluster(fw, &asked)
	fw.Error(&metav1.Status{Status: metav1.StatusFailure, Code: 410, Reason: metav1.StatusReasonExpired, Message: "too old resource version: 1 (500)"})

	q := domain.ListQuery{TypeRef: domain.TypeRef{Cluster: "test", Group: "apps", Version: "v1", Resource: "deployments"}}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := c.Watch(ctx, q, "", "1", func(domain.WatchEvent) {})
	if domain.StatusOf(err) != 410 {
		t.Fatalf("want 410, got %v", err)
	}
}

func TestRetiredClusterEndsItsWatches(t *testing.T) {
	fw := watch.NewFakeWithChanSize(1, false)
	var asked ktesting.WatchActionImpl
	c := testCluster(fw, &asked)
	c.retired = make(chan struct{})
	done := make(chan error)
	go func() {
		q := domain.ListQuery{TypeRef: domain.TypeRef{Cluster: "test", Group: "apps", Version: "v1", Resource: "deployments"}}
		done <- c.Watch(context.Background(), q, "", "1", func(domain.WatchEvent) {})
	}()
	c.retire()
	c.retire() // twice: as often as it is dropped
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a retired cluster's watch went on")
	}
}
