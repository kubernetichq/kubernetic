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

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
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
	// denyBuiltIns refuses updates to built-ins, as the admission policy does.
	denyBuiltIns bool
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
	// Admission runs first, so the policy answers even when the object exists.
	if c.denyBuiltIns && o.Labels()["idp.kubernetic.io/built-in"] == "true" {
		return nil, domain.Forbidden("ValidatingAdmissionPolicy 'kubernetic-idp-built-ins' denied request: built-in IDP objects can't be created, changed or deleted")
	}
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

func (c *fakeCluster) Update(_ context.Context, o domain.Object) (domain.Object, error) {
	if c.denyBuiltIns && o.Labels()["idp.kubernetic.io/built-in"] == "true" {
		return nil, domain.Invalid("ValidatingAdmissionPolicy 'kubernetic-idp-built-ins' denied request: built-in IDP objects can't be created, changed or deleted")
	}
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
			svc := NewService(fleet(), time.Second)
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
	svc := NewService(fleet(), time.Second)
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
	return domain.Object{"apiVersion": "idp.kubernetic.io/v1alpha1", "kind": kind, "metadata": meta, "spec": spec}
}

func crd(kind, plural string) domain.Object {
	return domain.Object{"kind": "CustomResourceDefinition", "metadata": map[string]any{"name": plural + ".idp.kubernetic.io"}, "spec": map[string]any{
		"group": "idp.kubernetic.io", "names": map[string]any{"kind": kind, "plural": plural}, "versions": []any{map[string]any{"name": "v1alpha1"}},
	}}
}

func TestInstall(t *testing.T) {
	v1 := map[string]any{"title": "v1"}
	v2 := map[string]any{"title": "v2"}
	builtIn := map[string]any{"idp.kubernetic.io/built-in": "true"}
	subjects := func(names ...string) map[string]any {
		var out []any
		for _, n := range names {
			out = append(out, map[string]any{"kind": "User", "name": n})
		}
		return map[string]any{"subjects": out}
	}
	live := func() map[string][]domain.Object {
		return map[string][]domain.Object{
			"Page": {
				seedObj("Page", "same", "", 1, v2, nil),       // Installed, already at this seed.
				seedObj("Page", "old", "", 1, v1, nil),        // Installed by an older version, never edited.
				seedObj("Page", "upgraded", "3", 3, v1, nil),  // Upgraded by an install before, not edited since.
				seedObj("Page", "edited", "", 2, v1, nil),     // Edited after install.
				seedObj("Page", "studio", "", 1, v1, builtIn), // Built-in, behind the admission policy.
			},
			"AccessPolicy": {seedObj("AccessPolicy", AdminPolicy, "", 4, subjects("sam@example.com"), nil)},
		}
	}
	bundle := func() Bundle {
		return Bundle{
			CRDs:      []domain.Object{crd("Page", "pages"), crd("AccessPolicy", "accesspolicies"), crd("Cluster", "clusters")},
			Admission: []domain.Object{obj("ValidatingAdmissionPolicy", "", "built-ins")},
			Seed: []domain.Object{
				seedObj("Page", "same", "", 0, v2, nil),
				seedObj("Page", "old", "", 0, v2, nil),
				seedObj("Page", "upgraded", "", 0, v2, nil),
				seedObj("Page", "edited", "", 0, v2, nil),
				seedObj("Page", "studio", "", 0, v2, builtIn),
				seedObj("Page", "fleet", "", 0, v2, nil),
				seedObj("AccessPolicy", AdminPolicy, "", 0, subjects(), nil),
			},
		}
	}
	tests := []struct {
		name    string
		replace bool
		want    []string
	}{
		{"default", false, []string{
			"Page/same: up to date",
			"Page/old: updated",
			"Page/upgraded: updated",
			"Page/edited: edited since install, kept (--replace overwrites it)",
			"Page/studio: built-in, can't be updated once the admission policy is in place",
			"Page/fleet: created",
			"AccessPolicy/platform-admins: edited since install, kept (--replace overwrites it)",
		}},
		{"replace", true, []string{
			"Page/same: up to date",
			"Page/old: updated",
			"Page/upgraded: updated",
			"Page/edited: replaced, edits discarded",
			"Page/studio: built-in, can't be updated once the admission policy is in place",
			"Page/fleet: created",
			"AccessPolicy/platform-admins: replaced, edits discarded",
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			hub := &fakeCluster{user: domain.User{Username: "dana@example.com"}, objects: live(), denyBuiltIns: true}
			clusters := &fakeClusters{hub: "hub", clusters: map[string]*fakeCluster{"hub": hub}}
			var steps []string
			err := NewInstaller(clusters).Install(context.Background(), bundle(), InstallOptions{Replace: tt.replace}, func(s InstallStep) {
				if s.Kind == "Page" || s.Kind == "AccessPolicy" {
					steps = append(steps, s.Kind+"/"+s.Name+": "+s.Action)
				}
			})
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(steps, tt.want) {
				t.Fatalf("steps:\n%v\nwant:\n%v", strings.Join(steps, "\n"), strings.Join(tt.want, "\n"))
			}
			// Install's own writes are not edits: running it again finds everything as it left it.
			var again []string
			err = NewInstaller(clusters).Install(context.Background(), bundle(), InstallOptions{}, func(s InstallStep) {
				if (s.Kind == "Page" || s.Kind == "AccessPolicy") && s.Action != "up to date" {
					again = append(again, s.Kind+"/"+s.Name+": "+s.Action)
				}
			})
			if err != nil {
				t.Fatal(err)
			}
			wantAgain := []string{"Page/studio: built-in, can't be updated once the admission policy is in place"}
			if !tt.replace {
				wantAgain = []string{"Page/edited: edited since install, kept (--replace overwrites it)", wantAgain[0],
					"AccessPolicy/platform-admins: edited since install, kept (--replace overwrites it)"}
			}
			if !slices.Equal(again, wantAgain) {
				t.Errorf("second install:\n%v\nwant:\n%v", strings.Join(again, "\n"), strings.Join(wantAgain, "\n"))
			}
			// An update records the generation it moves the object to.
			for _, o := range hub.updated {
				if o.Name() == "upgraded" {
					if got := o.Metadata()["annotations"].(map[string]any)[InstalledGeneration]; got != "4" {
						t.Errorf("upgraded: installed-generation %v, want 4", got)
					}
				}
				if o.Name() == AdminPolicy {
					got := o.Lookup("spec", "subjects").([]any)
					if len(got) != 2 {
						t.Errorf("platform-admins must keep sam and add dana, got %v", got)
					}
				}
			}
		})
	}
}

func TestInstallMissingBuiltInFails(t *testing.T) {
	hub := &fakeCluster{user: domain.User{Username: "dana@example.com"}, objects: map[string][]domain.Object{}, denyBuiltIns: true}
	clusters := &fakeClusters{hub: "hub", clusters: map[string]*fakeCluster{"hub": hub}}
	bundle := Bundle{
		CRDs: []domain.Object{crd("Page", "pages"), crd("Cluster", "clusters")},
		Seed: []domain.Object{seedObj("Page", "studio", "", 0, map[string]any{}, map[string]any{"idp.kubernetic.io/built-in": "true"})},
	}
	err := NewInstaller(clusters).Install(context.Background(), bundle, InstallOptions{}, func(InstallStep) {})
	if domain.StatusOf(err) != 403 {
		t.Fatalf("want the admission policy's 403, got %v", err)
	}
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
	c := NewClusterStatusController(f, time.Minute, time.Second, slog.New(slog.DiscardHandler))
	if err := c.Reconcile(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := hub.statuses["hub"]["phase"]; got != "Ready" {
		t.Errorf("hub: phase %v, want Ready", got)
	}
	if got := hub.statuses["prod-gone"]["phase"]; got != "Unreachable" {
		t.Errorf("prod-gone: phase %v, want Unreachable", got)
	}
}

func TestClusterStatusControllerBeforeInstall(t *testing.T) {
	f := &fakeClusters{hub: "hub", clusters: map[string]*fakeCluster{"hub": {objects: map[string][]domain.Object{}}}}
	if err := NewClusterStatusController(f, time.Minute, time.Second, slog.New(slog.DiscardHandler)).Reconcile(context.Background()); err != nil {
		t.Fatalf("no Cluster type yet should be nothing to do, got %v", err)
	}
}
