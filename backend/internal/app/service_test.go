package app

import (
	"context"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// fakeClusters is a fleet in memory: each cluster lists its objects by
// resource, or fails every call with its error.
type fakeClusters struct {
	hub      string
	clusters map[string]*fakeCluster
}

func (f *fakeClusters) Hub() string { return f.hub }

func (f *fakeClusters) Client(_ context.Context, name string) (ClusterAPI, error) {
	c, ok := f.clusters[name]
	if !ok {
		return nil, domain.Unavailable("no route to %s", name)
	}
	return c, nil
}

type fakeCluster struct {
	ClusterAPI // Calls a test doesn't expect panic.
	objects    map[string][]domain.Object
	err        error
	created    []domain.Object
	applied    []domain.Object
	user       domain.User
	mu         sync.Mutex
	statuses   map[string]map[string]any
	updated    []domain.Object
	deleted    []string
}

func (c *fakeCluster) List(_ context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	if c.err != nil {
		return domain.ObjectList{}, c.err
	}
	objs, ok := c.objects[q.Resource]
	if !ok {
		return domain.ObjectList{}, domain.NotFound("no type %s", q.Resource)
	}
	out := make([]domain.Object, len(objs))
	for i, o := range objs {
		out[i] = domain.Object{"metadata": o.Metadata(), "kind": o.Kind()}
	}
	return domain.ObjectList{Items: out, ResourceVersion: "100"}, nil
}

func (c *fakeCluster) WhoAmI(context.Context) (domain.User, error)   { return c.user, nil }
func (c *fakeCluster) Server() string                                { return "https://127.0.0.1:6443" }
func (c *fakeCluster) WaitEstablished(context.Context, string) error { return nil }

func (c *fakeCluster) Apply(_ context.Context, o domain.Object) (domain.Object, error) {
	c.applied = append(c.applied, o)
	return o, nil
}

func (c *fakeCluster) Create(_ context.Context, o domain.Object) (domain.Object, error) {
	for _, existing := range c.objects[o.Kind()] {
		if existing.Name() == o.Name() {
			return nil, &domain.Error{Status: 409, Reason: "AlreadyExists", Message: "exists"}
		}
	}
	c.created = append(c.created, o)
	if c.objects != nil {
		stored := maps.Clone(o)
		stored["metadata"] = maps.Clone(o.Metadata())
		stored.Metadata()["generation"] = int64(1)
		c.objects[o.Kind()] = append(c.objects[o.Kind()], stored)
	}
	return o, nil
}

func (c *fakeCluster) Get(_ context.Context, ref domain.ObjectRef) (domain.Object, error) {
	for _, objs := range c.objects {
		for _, o := range objs {
			if o.Name() == ref.Name {
				return o, nil
			}
		}
	}
	return nil, domain.NotFound("%s %s not found", ref.Resource, ref.Name)
}

// Delete deletes by resource and name, taking a kind's resource to be its plural.
func (c *fakeCluster) Delete(_ context.Context, ref domain.ObjectRef) error {
	for kind, objs := range c.objects {
		plural := strings.ToLower(kind) + "s"
		if strings.HasSuffix(plural, "ys") {
			plural = strings.TrimSuffix(plural, "ys") + "ies"
		}
		if plural != ref.Resource {
			continue
		}
		for i, o := range objs {
			if o.Name() == ref.Name {
				c.objects[kind] = slices.Delete(objs, i, i+1)
				c.deleted = append(c.deleted, kind+"/"+ref.Name)
				return nil
			}
		}
	}
	return domain.NotFound("%s %s not found", ref.Resource, ref.Name)
}

func (c *fakeCluster) Update(_ context.Context, o domain.Object) (domain.Object, error) {
	c.updated = append(c.updated, o)
	// Like the API server: store it, and bump the generation only when the spec changes.
	objs := c.objects[o.Kind()]
	for i, old := range objs {
		if old.Name() != o.Name() {
			continue
		}
		stored := maps.Clone(o)
		stored["metadata"] = maps.Clone(o.Metadata())
		gen := generation(old)
		if !sameJSON(old["spec"], o["spec"]) {
			gen++
		}
		stored.Metadata()["generation"] = gen
		objs[i] = stored
	}
	return o, nil
}

func obj(kind, ns, name string) domain.Object {
	return domain.Object{"kind": kind, "metadata": map[string]any{"name": name, "namespace": ns}}
}

func fleet() *fakeClusters {
	return &fakeClusters{hub: "hub", clusters: map[string]*fakeCluster{
		"hub": {objects: map[string][]domain.Object{
			"clusters":    {obj("Cluster", "", "prod-eu"), obj("Cluster", "", "prod-us"), obj("Cluster", "", "dev"), obj("Cluster", "", "prod-gone")},
			"deployments": {obj("Deployment", "b", "hub-web")},
		}},
		"prod-eu": {objects: map[string][]domain.Object{"deployments": {obj("Deployment", "a", "web"), obj("Deployment", "b", "api")}}},
		"prod-us": {err: domain.Forbidden("no")},
		"dev":     {objects: map[string][]domain.Object{"deployments": {obj("Deployment", "a", "dev-web")}}},
		// prod-gone has no route: 503.
	}}
}

func TestListFansOut(t *testing.T) {
	tests := []struct {
		cluster    string
		wantItems  []string
		wantErrors []string
	}{
		// prod-us is forbidden and skipped; prod-gone is unreachable and reported.
		{"prod-*", []string{"prod-eu/a/web", "prod-eu/b/api"}, []string{"prod-gone"}},
		{"*", []string{"dev/a/dev-web", "prod-eu/a/web", "prod-eu/b/api", "hub/b/hub-web"}, []string{"prod-gone"}},
		{"prod-eu", []string{"prod-eu/a/web", "prod-eu/b/api"}, nil},
	}
	for _, tt := range tests {
		t.Run(tt.cluster, func(t *testing.T) {
			svc := NewService(fleet(), time.Second, nil)
			q := domain.ListQuery{TypeRef: domain.TypeRef{Cluster: tt.cluster, Group: "apps", Version: "v1", Resource: "deployments"}}
			res, err := svc.List(context.Background(), q)
			if err != nil {
				t.Fatal(err)
			}
			var items, errs []string
			for _, o := range res.Items {
				items = append(items, o[domain.ClusterField].(string)+"/"+o.Namespace()+"/"+o.Name())
			}
			for _, e := range res.Errors {
				errs = append(errs, e.Cluster)
			}
			if !slices.Equal(items, tt.wantItems) || !slices.Equal(errs, tt.wantErrors) {
				t.Fatalf("items %v errors %v", items, errs)
			}
			// A watch resumes each cluster that answered from its own version.
			for _, it := range tt.wantItems {
				cluster, _, _ := strings.Cut(it, "/")
				if res.ResourceVersions[cluster] != "100" {
					t.Fatalf("no resourceVersion for %s: %v", cluster, res.ResourceVersions)
				}
			}
			for _, cluster := range tt.wantErrors {
				if _, ok := res.ResourceVersions[cluster]; ok {
					t.Fatalf("resourceVersion for failed cluster %s", cluster)
				}
			}
		})
	}
}

func TestListOneClusterFailsWithItsError(t *testing.T) {
	svc := NewService(fleet(), time.Second, nil)
	_, err := svc.List(context.Background(), domain.ListQuery{TypeRef: domain.TypeRef{Cluster: "prod-us", Resource: "deployments"}})
	if domain.StatusOf(err) != 403 {
		t.Fatalf("want 403, got %v", err)
	}
}

func TestExecChecksTheContainerFirst(t *testing.T) {
	tests := []struct {
		name string
		pod  domain.Object
	}{
		{"unknown container", domain.Object{"metadata": map[string]any{"name": "p"}, "spec": map[string]any{"containers": []any{map[string]any{"name": "other"}}}}},
		{"not running", domain.Object{
			"metadata": map[string]any{"name": "p"},
			"spec":     map[string]any{"containers": []any{map[string]any{"name": "app"}}},
			"status":   map[string]any{"containerStatuses": []any{map[string]any{"name": "app", "state": map[string]any{"waiting": map[string]any{}}}}},
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := runningContainer(tt.pod, "app"); domain.StatusOf(err) != 400 {
				t.Fatalf("want 400, got %v", err)
			}
		})
	}
}

// seedObj is an IDP object as the hub holds it: at generation gen, recording
// installed as the generation an install last wrote (empty: none recorded).
func seedObj(kind, name, installed string, gen int64, spec map[string]any, labels map[string]any) domain.Object {
	meta := map[string]any{"name": name, "generation": gen, "resourceVersion": "7"}
	if installed != "" {
		meta["annotations"] = map[string]any{InstalledGeneration: installed}
	}
	if labels != nil {
		meta["labels"] = labels
	}
	return domain.Object{"apiVersion": "portal.kubernetic.io/v1alpha1", "kind": kind, "metadata": meta, "spec": spec}
}

func crd(kind, plural string) domain.Object {
	return domain.Object{"kind": "CustomResourceDefinition", "metadata": map[string]any{"name": plural + ".portal.kubernetic.io"}, "spec": map[string]any{
		"group": "portal.kubernetic.io", "names": map[string]any{"kind": kind, "plural": plural}, "versions": []any{map[string]any{"name": "v1alpha1"}},
	}}
}

func (c *fakeCluster) Probe(context.Context) (domain.ClusterProbe, error) {
	nodes, notReady := 2, 0
	return domain.ClusterProbe{Version: "v1.33.2", Nodes: &nodes, NotReadyNodes: &notReady}, nil
}

func (c *fakeCluster) PatchStatus(_ context.Context, ref domain.ObjectRef, status map[string]any) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.statuses == nil {
		c.statuses = map[string]map[string]any{}
	}
	c.statuses[ref.Name] = status
	return nil
}

func TestClusterStatusController(t *testing.T) {
	f := fleet()
	hub := f.clusters["hub"]
	hub.objects["clusters"] = []domain.Object{obj("Cluster", "", "hub"), obj("Cluster", "", "prod-gone")}
	phases := &recordedPhases{}
	c := NewClusterStatusController(f, time.Minute, time.Second, phases, slog.New(slog.DiscardHandler))
	if err := c.Reconcile(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := hub.statuses["hub"]["phase"]; got != "Ready" {
		t.Errorf("hub: phase %v, want Ready", got)
	}
	if got := hub.statuses["prod-gone"]["phase"]; got != "Unreachable" {
		t.Errorf("prod-gone: phase %v, want Unreachable", got)
	}
	if want := map[string]string{"hub": "Ready", "prod-gone": "Unreachable"}; !maps.Equal(phases.got, want) {
		t.Errorf("reported phases %v, want %v", phases.got, want)
	}

	// A Cluster deleted drops out of what the next pass reports.
	hub.objects["clusters"] = []domain.Object{obj("Cluster", "", "hub")}
	if err := c.Reconcile(context.Background()); err != nil {
		t.Fatal(err)
	}
	if want := map[string]string{"hub": "Ready"}; !maps.Equal(phases.got, want) {
		t.Errorf("reported phases %v, want %v", phases.got, want)
	}
}

func TestClusterStatusControllerBeforeInstall(t *testing.T) {
	f := &fakeClusters{hub: "hub", clusters: map[string]*fakeCluster{"hub": {objects: map[string][]domain.Object{}}}}
	phases := &recordedPhases{}
	if err := NewClusterStatusController(f, time.Minute, time.Second, phases, slog.New(slog.DiscardHandler)).Reconcile(context.Background()); err != nil {
		t.Fatalf("no Cluster type yet should be nothing to do, got %v", err)
	}
	if phases.got == nil || len(phases.got) != 0 {
		t.Errorf("want no clusters reported, got %v", phases.got)
	}
}

type recordedPhases struct{ got map[string]string }

func (r *recordedPhases) SetClusterPhases(p map[string]string) { r.got = p }
