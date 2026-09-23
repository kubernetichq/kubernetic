package kube

import (
	"slices"
	"testing"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/discovery/cached/memory"
	kubefake "k8s.io/client-go/kubernetes/fake"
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
	if got := c.resourceTypes(); !slices.Equal(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
}
