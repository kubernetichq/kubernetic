package http

import (
	"reflect"
	"testing"

	"github.com/danielgtaylor/huma/v2"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

func TestToAccessModel(t *testing.T) {
	a := domain.Access{
		User:     domain.User{Username: "dana", DisplayName: "Dana", Email: "dana@example.com", Groups: []string{"admins"}},
		Policies: []string{"admins"},
		Rules: []domain.AccessRule{
			{Clusters: []string{"prod-*"}, Namespaces: []string{"default"}, APIGroups: []string{"apps"}, Resources: []string{"deployments"}, Verbs: []string{"get", "list"}},
		},
		Pages:        []string{"*"},
		Studio:       true,
		Unconfigured: false,
	}
	got := toAccessModel(a)
	want := AccessModel{
		User:     UserModel{Username: "dana", DisplayName: "Dana", Email: "dana@example.com", Groups: []string{"admins"}},
		Policies: []string{"admins"},
		Rules: []AccessRuleModel{
			{Clusters: []string{"prod-*"}, Namespaces: []string{"default"}, APIGroups: []string{"apps"}, Resources: []string{"deployments"}, Verbs: []string{"get", "list"}},
		},
		Pages: []string{"*"}, Studio: true, Unconfigured: false,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestToAccessModelEmptyRules(t *testing.T) {
	got := toAccessModel(domain.Access{})
	if got.Rules == nil || len(got.Rules) != 0 {
		t.Fatalf("Rules = %v, want an empty (non-nil) slice", got.Rules)
	}
}

func TestToResourceTypeModels(t *testing.T) {
	ts := []domain.ResourceType{
		{
			Group: "apps", Version: "v1", Resource: "deployments", Kind: "Deployment", Namespaced: true,
			ShortNames: []string{"deploy"}, Categories: []string{"all"},
			PrinterColumns: []domain.PrinterColumn{{Name: "Ready", Type: "string", JSONPath: ".status.ready", Priority: 1}},
			Builtin:        true,
		},
	}
	got := toResourceTypeModels(ts)
	want := []ResourceTypeModel{{
		Group: "apps", Version: "v1", Resource: "deployments", Kind: "Deployment", Namespaced: true,
		ShortNames: []string{"deploy"}, Categories: []string{"all"},
		PrinterColumns: []PrinterColumnModel{{Name: "Ready", Type: "string", JSONPath: ".status.ready", Priority: 1}},
		Builtin:        true,
	}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestToResourceTypeModelsEmpty(t *testing.T) {
	got := toResourceTypeModels(nil)
	if len(got) != 0 {
		t.Fatalf("got %+v, want empty", got)
	}
}

func TestToListModel(t *testing.T) {
	l := domain.ListResult{
		Items: []domain.Object{{"kind": "Pod", "metadata": map[string]any{"name": "p1"}}},
		Errors: []domain.ClusterError{
			{Cluster: "prod-eu", Status: 503, Reason: "ServiceUnavailable", Message: "unreachable"},
		},
		ResourceVersions: map[string]string{"prod-eu": "123"},
	}
	got := toListModel(l)
	if len(got.Items) != 1 || got.Items[0]["kind"] != "Pod" {
		t.Fatalf("Items = %+v", got.Items)
	}
	if len(got.Errors) != 1 || got.Errors[0] != (ClusterErrorModel{Cluster: "prod-eu", Status: 503, Reason: "ServiceUnavailable", Message: "unreachable"}) {
		t.Fatalf("Errors = %+v", got.Errors)
	}
	if got.ResourceVersions["prod-eu"] != "123" {
		t.Fatalf("ResourceVersions = %+v", got.ResourceVersions)
	}
}

func TestToListModelNilResourceVersionsBecomeEmptyMap(t *testing.T) {
	got := toListModel(domain.ListResult{})
	if got.ResourceVersions == nil {
		t.Fatalf("ResourceVersions is nil, want an empty (non-nil) map")
	}
	if len(got.Items) != 0 || len(got.Errors) != 0 {
		t.Fatalf("got %+v", got)
	}
}

func TestToClusterCandidateModels(t *testing.T) {
	cs := []domain.ClusterCandidate{{Name: "prod-eu", Server: "https://x", Provider: "eks", Hub: true}}
	got := toClusterCandidateModels(cs)
	want := []ClusterCandidateModel{{Name: "prod-eu", Server: "https://x", Provider: "eks", Hub: true}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestToMetricsCandidateModels(t *testing.T) {
	ms := []domain.MetricsCandidate{{
		MetricsTarget: domain.MetricsTarget{Route: &domain.RouteRef{Namespace: "openshift-monitoring", Name: "thanos-querier", Host: "thanos.apps.example.com", CAData: []byte("pem")}},
		Kind:          domain.MetricsThanos,
		Reachable:     true, Version: "0.41.0",
	}, {
		MetricsTarget: domain.MetricsTarget{Service: domain.ServiceRef{Namespace: "monitoring", Name: "prometheus", Port: "web", Scheme: "http"}},
		Kind:          domain.MetricsPrometheus,
		Reachable:     true, Version: "2.50.0",
	}}
	got := toMetricsCandidateModels(ms)
	want := []MetricsCandidateModel{{
		Route:     &RouteRefModel{Namespace: "openshift-monitoring", Name: "thanos-querier", Host: "thanos.apps.example.com", CAData: "cGVt"},
		Kind:      "thanos",
		Reachable: true, Version: "0.41.0",
	}, {
		Service:   &ServiceRefModel{Namespace: "monitoring", Name: "prometheus", Port: "web", Scheme: "http"},
		Kind:      "prometheus",
		Reachable: true, Version: "2.50.0",
	}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestKubeObjectSchemaDescribesTheShape(t *testing.T) {
	schema := KubeObject{}.Schema(nil)
	if schema.Type != "object" {
		t.Fatalf("Type = %q", schema.Type)
	}
	want := []string{"apiVersion", "kind", "metadata"}
	if !reflect.DeepEqual(schema.Required, want) {
		t.Fatalf("Required = %v, want %v", schema.Required, want)
	}
	if !schema.AdditionalProperties.(bool) {
		t.Fatalf("AdditionalProperties = %v, want true", schema.AdditionalProperties)
	}
	if _, ok := schema.Properties["metadata"]; !ok {
		t.Fatalf("Properties missing metadata: %+v", schema.Properties)
	}
}

// A create may name its object by generateName alone (a CronJob's "Run now"
// creates a Job so), which the request schema must let through.
func TestKubeObjectSchemaTakesGenerateName(t *testing.T) {
	s := KubeObject{}.Schema(nil)
	s.PrecomputeMessages() // as registering it does
	for _, tc := range []struct {
		name string
		obj  map[string]any
		ok   bool
	}{
		{"a name", map[string]any{"apiVersion": "batch/v1", "kind": "Job", "metadata": map[string]any{"name": "run-1"}}, true},
		{"a generateName", map[string]any{"apiVersion": "batch/v1", "kind": "Job", "metadata": map[string]any{"generateName": "nightly-manual-"}}, true},
		{"no metadata", map[string]any{"apiVersion": "batch/v1", "kind": "Job"}, false},
		{"an empty name", map[string]any{"apiVersion": "batch/v1", "kind": "Job", "metadata": map[string]any{"name": ""}}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res := &huma.ValidateResult{}
			huma.Validate(nil, s, huma.NewPathBuffer([]byte{}, 0), huma.ModeWriteToServer, tc.obj, res)
			if ok := len(res.Errors) == 0; ok != tc.ok {
				t.Fatalf("valid = %v, want %v: %v", ok, tc.ok, res.Errors)
			}
		})
	}
}
