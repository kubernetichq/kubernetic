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

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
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
	// columns is the table the cluster prints every type in.
	columns  []domain.TableColumn
	err      error
	created  []domain.Object
	applied  []domain.Object
	user     domain.User
	mu       sync.Mutex
	statuses map[string]map[string]any
	updated  []domain.Object
	deleted  []string

	canI            bool
	canIErr         error
	lastVerb        string
	lastLogTail     int
	lastLogPrevious bool
	logLines        []string
	followedSince   time.Time
	followTail      int
	execCalled      bool
	execExit        int
	execErr         error
}

func (c *fakeCluster) CanI(_ context.Context, verb string, _ domain.ObjectRef, _ string) (bool, error) {
	c.lastVerb = verb
	return c.canI, c.canIErr
}

func (c *fakeCluster) Logs(_ context.Context, _ domain.ObjectRef, _ string, previous bool, tail int) ([]string, error) {
	c.lastLogPrevious = previous
	c.lastLogTail = tail
	return c.logLines, nil
}

func (c *fakeCluster) FollowLogs(_ context.Context, _ domain.ObjectRef, _ string, since time.Time, tail int, fn func(string)) error {
	c.followedSince = since
	c.followTail = tail
	for _, l := range c.logLines {
		fn(l)
	}
	return nil
}

func (c *fakeCluster) Exec(context.Context, domain.ObjectRef, string, []string, domain.ExecStreams) (int, error) {
	c.execCalled = true
	return c.execExit, c.execErr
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
	return domain.ObjectList{Items: out, Columns: c.columns, ResourceVersion: "100"}, nil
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

// A fan-out skips a cluster that refuses the caller for the sake of the ones
// that answer. When none does, an empty list would say "there are none".
func TestListFanOutNobodyAnswersButOneRefuses(t *testing.T) {
	svc := NewService(fleet(), time.Second, nil)
	list := func(cluster, resource string) (domain.ListResult, error) {
		return svc.List(context.Background(), domain.ListQuery{TypeRef: domain.TypeRef{Cluster: cluster, Group: "apps", Version: "v1", Resource: resource}})
	}
	// prod-us is the only cluster the glob matches, and it refuses.
	if _, err := list("prod-u*", "deployments"); domain.StatusOf(err) != 403 {
		t.Fatalf("every matched cluster refuses: want its 403, got %v", err)
	}
	// One refuses and one is unreachable: that one is reported, on a partial (empty) result.
	svc = NewService(&fakeClusters{hub: "hub", clusters: map[string]*fakeCluster{
		"hub":       {objects: map[string][]domain.Object{"clusters": {obj("Cluster", "", "x-refuses"), obj("Cluster", "", "x-gone")}}},
		"x-refuses": {err: domain.Forbidden("no")},
	}}, time.Second, nil)
	res, err := list("x-*", "deployments")
	if err != nil || len(res.Errors) != 1 || res.Errors[0].Cluster != "x-gone" {
		t.Fatalf("one refuses, one is unreachable: %v, %v, want the unreachable one reported", res, err)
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
	return domain.Object{"apiVersion": "portal.kubernetic.com/v1alpha1", "kind": kind, "metadata": meta, "spec": spec}
}

func crd(kind, plural string) domain.Object {
	return domain.Object{"kind": "CustomResourceDefinition", "metadata": map[string]any{"name": plural + ".portal.kubernetic.com"}, "spec": map[string]any{
		"group": "portal.kubernetic.com", "names": map[string]any{"kind": kind, "plural": plural}, "versions": []any{map[string]any{"name": "v1alpha1"}},
	}}
}

func (c *fakeCluster) Probe(context.Context) (domain.ClusterProbe, error) {
	nodes, notReady := 2, 0
	return domain.ClusterProbe{Version: "v1.33.2", Nodes: &nodes, NotReadyNodes: &notReady}, nil
}

func (c *fakeCluster) PatchStatus(_ context.Context, ref domain.ObjectRef, status map[string]any) (domain.Object, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.statuses == nil {
		c.statuses = map[string]map[string]any{}
	}
	c.statuses[ref.Name] = status
	return domain.Object{"metadata": map[string]any{"name": ref.Name}, "status": status}, nil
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

func TestLoginNotSupported(t *testing.T) {
	svc := NewService(fleet(), time.Second, nil)
	err := svc.Login(context.Background(), "prod-eu")
	if domain.StatusOf(err) != 405 {
		t.Fatalf("got %v", err)
	}
}

type loginClusters struct {
	*fakeClusters
	calledWith string
}

func (l *loginClusters) Login(_ context.Context, cluster string) error {
	l.calledWith = cluster
	return nil
}

func TestLoginDelegatesToTheClusters(t *testing.T) {
	lc := &loginClusters{fakeClusters: fleet()}
	svc := NewService(lc, time.Second, nil)
	if err := svc.Login(context.Background(), "prod-eu"); err != nil {
		t.Fatal(err)
	}
	if lc.calledWith != "prod-eu" {
		t.Fatalf("Login called with %q, want prod-eu", lc.calledWith)
	}
}

func TestCreateTagsTheCluster(t *testing.T) {
	svc := NewService(fleet(), time.Second, nil)
	created, err := svc.Create(context.Background(), "dev", obj("Deployment", "a", "new-web"))
	if err != nil {
		t.Fatal(err)
	}
	if created[domain.ClusterField] != "dev" {
		t.Fatalf("got %+v, want $cluster=dev", created)
	}
	if len(created) == 0 {
		t.Fatalf("nothing created")
	}
}

func TestApplyStripsStatusAndTagsTheCluster(t *testing.T) {
	f := fleet()
	svc := NewService(f, time.Second, nil)
	toApply := obj("Deployment", "a", "web")
	toApply["status"] = map[string]any{"readyReplicas": 3}
	applied, err := svc.Apply(context.Background(), "prod-eu", toApply)
	if err != nil {
		t.Fatal(err)
	}
	if applied[domain.ClusterField] != "prod-eu" {
		t.Fatalf("got %+v", applied)
	}
	got := f.clusters["prod-eu"].applied
	if len(got) != 1 {
		t.Fatalf("got %d applied objects, want 1", len(got))
	}
	if _, ok := got[0]["status"]; ok {
		t.Fatalf("status was not stripped: %+v", got[0])
	}
}

func TestLogsUsesTheStandardTail(t *testing.T) {
	f := fleet()
	f.clusters["prod-eu"].logLines = []string{"a", "b"}
	svc := NewService(f, time.Second, nil)
	got, err := svc.Logs(context.Background(), domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "prod-eu"}, Name: "web"}, "app", true)
	if err != nil {
		t.Fatal(err)
	}
	if !f.clusters["prod-eu"].lastLogPrevious {
		t.Fatal("the previous run was not asked for")
	}
	if !slices.Equal(got, []string{"a", "b"}) {
		t.Fatalf("got %q", got)
	}
	if f.clusters["prod-eu"].lastLogTail != LogTail {
		t.Fatalf("tail = %d, want %d", f.clusters["prod-eu"].lastLogTail, LogTail)
	}
}

func TestFollowLogsRequiresAContainer(t *testing.T) {
	svc := NewService(fleet(), time.Second, nil)
	err := svc.FollowLogs(context.Background(), domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "prod-eu"}}, "", time.Time{}, func(string) {})
	if domain.StatusOf(err) != 400 {
		t.Fatalf("got %v", err)
	}
}

func TestFollowLogsUsesTheFollowTailAndEmits(t *testing.T) {
	f := fleet()
	f.clusters["prod-eu"].logLines = []string{"x", "y"}
	svc := NewService(f, time.Second, nil)
	since := time.Now().Add(-time.Hour)
	var got []string
	err := svc.FollowLogs(context.Background(), domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "prod-eu"}}, "app", since, func(l string) { got = append(got, l) })
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, []string{"x", "y"}) {
		t.Fatalf("got %q", got)
	}
	c := f.clusters["prod-eu"]
	if c.followTail != LogFollowTail || !c.followedSince.Equal(since) {
		t.Fatalf("tail=%d since=%v", c.followTail, c.followedSince)
	}
}

func runningPod(container string) domain.Object {
	return domain.Object{
		"metadata": map[string]any{"name": "p", "namespace": "a"},
		"spec":     map[string]any{"containers": []any{map[string]any{"name": container}}},
		"status":   map[string]any{"containerStatuses": []any{map[string]any{"name": container, "state": map[string]any{"running": map[string]any{}}}}},
	}
}

func TestExecRequiresACommand(t *testing.T) {
	svc := NewService(fleet(), time.Second, nil)
	_, err := svc.Exec(context.Background(), domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "prod-eu"}}, "app", nil, domain.ExecStreams{}, func() {})
	if domain.StatusOf(err) != 400 {
		t.Fatalf("got %v", err)
	}
}

func TestExecChecksAccessBeforeOpening(t *testing.T) {
	f := fleet()
	c := f.clusters["prod-eu"]
	c.objects["pods"] = []domain.Object{runningPod("app")}
	c.canI = false
	svc := NewService(f, time.Second, nil)
	opened := false
	_, err := svc.Exec(context.Background(), domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "prod-eu"}, Name: "p"}, "app", []string{"sh"}, domain.ExecStreams{}, func() { opened = true })
	if domain.StatusOf(err) != 403 {
		t.Fatalf("got %v", err)
	}
	if opened {
		t.Fatalf("onOpen was called despite being forbidden")
	}
	if c.lastVerb != "create" {
		t.Fatalf("CanI verb = %q, want create", c.lastVerb)
	}
	if c.execCalled {
		t.Fatalf("Exec was called despite being forbidden")
	}
}

func TestExecOpensAndRunsWhenAllowed(t *testing.T) {
	f := fleet()
	c := f.clusters["prod-eu"]
	c.objects["pods"] = []domain.Object{runningPod("app")}
	c.canI = true
	c.execExit = 2
	svc := NewService(f, time.Second, nil)
	opened := false
	exit, err := svc.Exec(context.Background(), domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "prod-eu"}, Name: "p"}, "app", []string{"sh"}, domain.ExecStreams{}, func() { opened = true })
	if err != nil {
		t.Fatal(err)
	}
	if !opened {
		t.Fatalf("onOpen was not called")
	}
	if !c.execCalled {
		t.Fatalf("Exec was not called")
	}
	if exit != 2 {
		t.Fatalf("exit = %d, want 2", exit)
	}
}

// Clusters of different versions print a type with different columns: a
// fan-out names them all once, in the clusters' order.
func TestListFanOutMergesTableColumns(t *testing.T) {
	f := fleet()
	f.clusters["prod-eu"].columns = []domain.TableColumn{{Name: "Name"}, {Name: "Ready"}, {Name: "Age"}}
	f.clusters["dev"].columns = []domain.TableColumn{{Name: "Name"}, {Name: "Ready"}, {Name: "Paused", Priority: 1}}
	svc := NewService(f, time.Second, nil)
	q := domain.ListQuery{TypeRef: domain.TypeRef{Cluster: "*", Group: "apps", Version: "v1", Resource: "deployments"}}
	res, err := svc.List(context.Background(), q)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, c := range res.Columns {
		names = append(names, c.Name)
	}
	if len(names) != 4 || !slices.Contains(names, "Age") || !slices.Contains(names, "Paused") {
		t.Fatalf("columns %v", names)
	}

	q.Cluster = "prod-eu"
	if res, err = svc.List(context.Background(), q); err != nil || len(res.Columns) != 3 {
		t.Fatalf("one cluster's columns %v, %v", res.Columns, err)
	}
}

type licensedClusters struct {
	*fakeClusters
	license domain.License
}

func (l licensedClusters) License(context.Context) (domain.License, error) { return l.license, nil }

func TestLicense(t *testing.T) {
	ctx := context.Background()
	// Run locally, or without ee/: nothing is limited.
	if _, err := NewService(&fakeClusters{hub: "hub"}, time.Second, nil).License(ctx); domain.StatusOf(err) != 404 {
		t.Fatalf("unlimited: %v", err)
	}
	want := domain.License{Free: true, Clusters: domain.ClusterAllowance{Limit: 2, Registered: 1}}
	got, err := NewService(licensedClusters{&fakeClusters{hub: "hub"}, want}, time.Second, nil).License(ctx)
	if err != nil || got != want {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestPatchStatus(t *testing.T) {
	f := fleet()
	s := NewService(f, 0, nil)
	ctx := context.Background()
	ref := domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "hub", Group: "argoproj.io", Version: "v1alpha1", Resource: "rollouts"}, Namespace: "shop", Name: "web"}
	if _, err := s.PatchStatus(ctx, ref, map[string]any{"status": map[string]any{"abort": true}}); err != nil {
		t.Fatal(err)
	}
	if got := f.clusters["hub"].statuses["web"]; got["abort"] != true {
		t.Errorf("status patched: %v", got)
	}
	for _, patch := range []map[string]any{{"spec": map[string]any{}}, {"status": map[string]any{}, "spec": map[string]any{}}, {"status": nil}, {}} {
		if _, err := s.PatchStatus(ctx, ref, patch); domain.StatusOf(err) != 400 {
			t.Errorf("%v: got %v, want a 400", patch, err)
		}
	}
	own := domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "hub", Group: domain.IDPGroup, Version: "v1alpha1", Resource: "clusters"}, Name: "hub"}
	if _, err := s.PatchStatus(ctx, own, map[string]any{"status": map[string]any{"phase": "Ready"}}); domain.StatusOf(err) != 405 {
		t.Errorf("the portal's own: got %v, want a 405", err)
	}
}
