package domain

import (
	"slices"
	"testing"
)

func TestObjectAccessors(t *testing.T) {
	o := Object{
		"apiVersion": "apps/v1",
		"kind":       "Deployment",
		"metadata": map[string]any{
			"name":      "web",
			"namespace": "prod",
			"labels":    map[string]any{"app": "web"},
		},
	}
	if o.APIVersion() != "apps/v1" {
		t.Fatalf("APIVersion() = %q", o.APIVersion())
	}
	if o.Kind() != "Deployment" {
		t.Fatalf("Kind() = %q", o.Kind())
	}
	if o.Name() != "web" {
		t.Fatalf("Name() = %q", o.Name())
	}
	if o.Namespace() != "prod" {
		t.Fatalf("Namespace() = %q", o.Namespace())
	}
	if labels := o.Labels(); labels["app"] != "web" {
		t.Fatalf("Labels() = %v", labels)
	}
	if o.Group() != "apps" {
		t.Fatalf("Group() = %q", o.Group())
	}
}

func TestObjectAccessorsOnMissingFields(t *testing.T) {
	o := Object{}
	if o.APIVersion() != "" || o.Kind() != "" || o.Name() != "" || o.Namespace() != "" {
		t.Fatalf("expected empty strings on a bare object, got %+v", o)
	}
	if o.Metadata() != nil {
		t.Fatalf("Metadata() = %v, want nil", o.Metadata())
	}
	if o.Labels() != nil {
		t.Fatalf("Labels() = %v, want nil", o.Labels())
	}
	if o.Group() != "" {
		t.Fatalf("Group() = %q, want empty for the core group", o.Group())
	}
}

func TestSplitAPIVersion(t *testing.T) {
	tests := []struct {
		in          string
		group, vers string
	}{
		{"apps/v1", "apps", "v1"},
		{"v1", "", "v1"},
		{"argoproj.io/v1alpha1", "argoproj.io", "v1alpha1"},
		{"", "", ""},
	}
	for _, tt := range tests {
		group, vers := SplitAPIVersion(tt.in)
		if group != tt.group || vers != tt.vers {
			t.Errorf("SplitAPIVersion(%q) = %q, %q, want %q, %q", tt.in, group, vers, tt.group, tt.vers)
		}
	}
}

func TestObjectLookup(t *testing.T) {
	o := Object{
		"spec": map[string]any{
			"containers": []any{"nginx"},
			"replicas":   3,
		},
	}
	if got := o.Lookup("spec", "replicas"); got != 3 {
		t.Fatalf("Lookup(spec, replicas) = %v", got)
	}
	if got, ok := o.Lookup("spec", "containers").([]any); !ok || !slices.Equal(got, []any{"nginx"}) {
		t.Fatalf("Lookup(spec, containers) = %v", got)
	}
	if got := o.Lookup("spec", "missing"); got != nil {
		t.Fatalf("Lookup(spec, missing) = %v, want nil", got)
	}
	// spec.replicas is a number, not a map: looking further into it must not panic.
	if got := o.Lookup("spec", "replicas", "nested"); got != nil {
		t.Fatalf("Lookup through a non-map = %v, want nil", got)
	}
	if got := o.Lookup(); got == nil {
		t.Fatalf("Lookup() with no path should return the object itself")
	}
}

func TestIsClientField(t *testing.T) {
	if !IsClientField(ClusterField) || !IsClientField(BuiltInField) || !IsClientField(CellsField) {
		t.Fatalf("ClusterField, BuiltInField and CellsField should be client fields")
	}
	if IsClientField("metadata") || IsClientField("spec") {
		t.Fatalf("ordinary Kubernetes fields should not be client fields")
	}
}

func TestMergeColumns(t *testing.T) {
	got := MergeColumns([]TableColumn{{Name: "Name"}, {Name: "Ready", Description: "first"}}, []TableColumn{{Name: "Ready", Description: "second"}, {Name: "IP", Priority: 1}})
	if len(got) != 3 || got[1].Description != "first" || got[2].Name != "IP" || got[2].Priority != 1 {
		t.Fatalf("MergeColumns = %+v", got)
	}
	if got := MergeColumns(nil, nil); len(got) != 0 {
		t.Fatalf("MergeColumns(nil, nil) = %+v", got)
	}
}
