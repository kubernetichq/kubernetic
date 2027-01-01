package localstore

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

var types = []domain.ResourceType{
	{Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: "pages", Kind: "Page"},
	{Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: "clusters", Kind: "Cluster"},
}

func typeRef(resource string) domain.TypeRef {
	return domain.TypeRef{Cluster: "local", Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: resource}
}

func ref(resource, name string) domain.ObjectRef {
	return domain.ObjectRef{TypeRef: typeRef(resource), Name: name}
}

func page(name, title string) domain.Object {
	return domain.Object{"apiVersion": domain.IDPGroup + "/" + domain.IDPVersion, "kind": "Page", "metadata": map[string]any{"name": name}, "spec": map[string]any{"title": title}}
}

func open(t *testing.T, dir string) *Store {
	t.Helper()
	s, err := Open(dir, types, map[string][]domain.Object{"clusters": ContextClusters([]domain.ClusterCandidate{
		{Name: "dev", Server: "https://127.0.0.1:6443", Provider: "kind"},
		{Name: "prod", Server: "https://prod.example", Provider: "gke"},
	})})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func names(t *testing.T, s *Store, resource string) []string {
	t.Helper()
	l, err := s.List(context.Background(), domain.ListQuery{TypeRef: typeRef(resource)})
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, o := range l.Items {
		out = append(out, o.Name())
	}
	return out
}

func TestStoreKeepsObjectsInFiles(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s := open(t, dir)

	created, err := s.Create(ctx, page("home", "Home"))
	if err != nil {
		t.Fatal(err)
	}
	meta := created.Metadata()
	if meta["uid"] == "" || meta["creationTimestamp"] == "" || meta["generation"] != float64(1) || meta["resourceVersion"] == "" {
		t.Errorf("created without its metadata: %v", meta)
	}
	if _, err := s.Create(ctx, page("home", "Again")); domain.AsError(err).Reason != "AlreadyExists" {
		t.Errorf("create twice: want AlreadyExists, got %v", err)
	}
	if _, err := s.Create(ctx, page("../escape", "x")); domain.StatusOf(err) != 422 {
		t.Errorf("a name that is no file name: want 422, got %v", err)
	}
	if _, err := s.Create(ctx, domain.Object{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": map[string]any{"name": "web"}}); domain.StatusOf(err) != 404 {
		t.Errorf("a type the store doesn't serve: want 404, got %v", err)
	}

	// An update from a stale read is a conflict; from the latest, the generation moves on.
	created["spec"] = map[string]any{"title": "Start"}
	updated, err := s.Update(ctx, created)
	if err != nil || updated.Metadata()["generation"] != float64(2) || updated.Metadata()["uid"] != meta["uid"] {
		t.Fatalf("update: %v %v", updated, err)
	}
	if _, err := s.Update(ctx, created); domain.AsError(err).Reason != "Conflict" {
		t.Errorf("update from a stale read: want Conflict, got %v", err)
	}
	patched, err := s.Patch(ctx, ref("pages", "home"), map[string]any{"metadata": map[string]any{"labels": map[string]any{"team": "a"}}})
	if err != nil || patched.Metadata()["generation"] != float64(2) || patched.Lookup("spec", "title") != "Start" {
		t.Fatalf("patch of labels alone: %v %v", patched, err)
	}
	if _, err := s.Update(ctx, page("nope", "x")); domain.StatusOf(err) != 404 {
		t.Errorf("update what isn't there: want 404, got %v", err)
	}
	if _, err := s.Apply(ctx, page("applied", "Applied")); err != nil {
		t.Errorf("apply what isn't there creates it: %v", err)
	}

	raw, err := os.ReadFile(filepath.Join(dir, "pages", "home.yaml"))
	if err != nil || !strings.Contains(string(raw), "title: Start") || strings.Contains(string(raw), "resourceVersion") {
		t.Errorf("file: %s %v", raw, err)
	}

	// A new process finds what was saved, and a file written by hand.
	if err := os.WriteFile(filepath.Join(dir, "pages", "by-hand.yaml"), []byte("apiVersion: portal.kubernetic.com/v1alpha1\nkind: Page\nmetadata:\n  name: by-hand\nspec:\n  title: By hand\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	s = open(t, dir)
	if got := names(t, s, "pages"); !slices.Equal(got, []string{"applied", "by-hand", "home"}) {
		t.Errorf("after reopening: %v", got)
	}
	home, err := s.Get(ctx, ref("pages", "home"))
	if err != nil || home.Metadata()["uid"] != meta["uid"] || home.Metadata()["generation"] != float64(2) || home.Labels()["team"] != "a" {
		t.Errorf("home after reopening: %v %v", home, err)
	}
	if l, _ := s.List(ctx, domain.ListQuery{TypeRef: typeRef("pages"), Name: "nothing-has-this-name"}); len(l.Items) != 0 {
		t.Errorf("a name nothing has lists %d objects", len(l.Items))
	}
	l, _ := s.List(ctx, domain.ListQuery{TypeRef: typeRef("pages"), LabelSelector: "team=a"})
	if len(l.Items) != 1 || l.Items[0].Name() != "home" {
		t.Errorf("by label: %v", l.Items)
	}

	if err := s.Delete(ctx, ref("pages", "home")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "pages", "home.yaml")); !os.IsNotExist(err) {
		t.Errorf("the file outlived its object: %v", err)
	}
	if err := s.Delete(ctx, ref("pages", "home")); domain.StatusOf(err) != 404 {
		t.Errorf("delete twice: want 404, got %v", err)
	}
}

func TestStoreRefusesAFileItCantServe(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "pages"), 0o700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "pages", "home.yaml")
	if err := os.WriteFile(file, []byte("kind: Page\nmetadata:\n  name: other\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(dir, types, nil); err == nil || !strings.Contains(err.Error(), file) {
		t.Errorf("want an error naming %s, got %v", file, err)
	}
}

// Every kubeconfig context is a Cluster with no file; saving one writes it,
// and deleting that brings the context's back. Status is never in a file.
func TestStoreDefaults(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s := open(t, dir)
	if got := names(t, s, "clusters"); !slices.Equal(got, []string{"dev", "prod"}) {
		t.Fatalf("clusters %v, want the contexts", got)
	}
	if err := s.Delete(ctx, ref("clusters", "dev")); domain.StatusOf(err) != 405 {
		t.Errorf("delete a context's Cluster: want it refused, got %v", err)
	}
	if _, err := s.PatchStatus(ctx, ref("clusters", "dev"), map[string]any{"phase": "Ready", "nodeCount": 3}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "clusters", "dev.yaml")); !os.IsNotExist(err) {
		t.Errorf("a status wrote a file: %v", err)
	}

	dev, _ := s.Get(ctx, ref("clusters", "dev"))
	if dev.Kind() != "Cluster" || dev.Lookup("status", "phase") != "Ready" || dev.Lookup("spec", "server") != "https://127.0.0.1:6443" {
		t.Fatalf("dev: %v", dev)
	}
	dev["spec"].(map[string]any)["environment"] = "staging"
	if _, err := s.Update(ctx, dev); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "clusters", "dev.yaml"))
	if err != nil || !strings.Contains(string(raw), "environment: staging") || strings.Contains(string(raw), "status") {
		t.Errorf("file: %s %v", raw, err)
	}
	if dev, _ = open(t, dir).Get(ctx, ref("clusters", "dev")); dev.Lookup("spec", "environment") != "staging" {
		t.Errorf("after reopening: %v", dev)
	}

	if err := s.Delete(ctx, ref("clusters", "dev")); err != nil {
		t.Fatal(err)
	}
	dev, err = s.Get(ctx, ref("clusters", "dev"))
	if err != nil || dev.Lookup("spec", "environment") != "development" || dev.Lookup("status", "phase") != "Ready" {
		t.Errorf("want the context's Cluster back with what was last found of it, got %v %v", dev, err)
	}
}

func TestStoreWatch(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := open(t, t.TempDir())
	l, _ := s.List(ctx, domain.ListQuery{TypeRef: typeRef("pages")})

	// Changes between the list and the watch are not lost.
	if _, err := s.Create(ctx, page("home", "Home")); err != nil {
		t.Fatal(err)
	}
	events := make(chan string, 10)
	done := make(chan error, 1)
	go func() {
		done <- s.Watch(ctx, domain.ListQuery{TypeRef: typeRef("pages")}, "", l.ResourceVersion, func(e domain.WatchEvent) {
			events <- e.Type + " " + e.Object.Name()
		})
	}()
	if _, err := s.Patch(ctx, ref("pages", "home"), map[string]any{"spec": map[string]any{"title": "Start"}}); err != nil {
		t.Fatal(err)
	}
	// Another type's changes are not this watch's.
	if _, err := s.PatchStatus(ctx, ref("clusters", "dev"), map[string]any{"phase": "Ready"}); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, ref("pages", "home")); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"ADDED home", "MODIFIED home", "DELETED home"} {
		if got := <-events; got != want {
			t.Errorf("event %q, want %q", got, want)
		}
	}
	cancel()
	if err := <-done; err != nil {
		t.Errorf("a watch that ends with its context: %v", err)
	}

	// A version the store never gave, as one from before a restart is.
	err := s.Watch(context.Background(), domain.ListQuery{TypeRef: typeRef("pages")}, "", "7", func(domain.WatchEvent) {})
	if domain.StatusOf(err) != 410 {
		t.Errorf("want 410, got %v", err)
	}
}

type contexts struct {
	app.Clusters
	app.Logins
	names   []string
	current string
}

func (c contexts) Contexts() []domain.ClusterCandidate {
	var out []domain.ClusterCandidate
	for _, n := range c.names {
		out = append(out, domain.ClusterCandidate{Name: n})
	}
	return out
}
func (c contexts) CurrentContext() string   { return c.current }
func (c contexts) Reload() (bool, error)    { return false, nil }
func (c contexts) Changed() <-chan struct{} { return nil }

func TestClustersPutTheStoreInTheHubsPlace(t *testing.T) {
	ctx := context.Background()
	s := open(t, t.TempDir())
	if _, err := NewClusters("dev", s, contexts{names: []string{"dev"}}); err == nil || !strings.Contains(err.Error(), "store.name") {
		t.Errorf("a context named like the store: want an error naming store.name, got %v", err)
	}
	c, err := NewClusters("local", s, contexts{names: []string{"dev", "prod"}, current: "prod"})
	if err != nil {
		t.Fatal(err)
	}
	if c.Hub() != "local" || c.DefaultCluster() != "prod" {
		t.Errorf("hub %q, default %q", c.Hub(), c.DefaultCluster())
	}
	hub, err := c.Client(ctx, "local")
	if err != nil {
		t.Fatal(err)
	}
	if hub.Server() != "" {
		t.Errorf("the store has no API server, got %q", hub.Server())
	}
	if ok, _ := hub.CanI(ctx, "create", ref("clusters", ""), ""); !ok {
		t.Error("the store is yours: want create on clusters allowed")
	}
	deployments := domain.TypeRef{Cluster: "local", Group: "apps", Version: "v1", Resource: "deployments"}
	if _, err := hub.List(ctx, domain.ListQuery{TypeRef: deployments}); domain.StatusOf(err) != 404 {
		t.Errorf("the store is no cluster: want 404 for deployments, got %v", err)
	}
	if ok, _ := hub.CanI(ctx, "list", domain.ObjectRef{TypeRef: deployments}, ""); ok {
		t.Error("want nothing allowed on what the store doesn't serve")
	}
	if l, err := hub.List(ctx, domain.ListQuery{TypeRef: typeRef("clusters")}); err != nil || len(l.Items) != 2 {
		t.Errorf("clusters: %v %v", l.Items, err)
	}
}

func TestStoreSetDefaults(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	dir := t.TempDir()
	s := open(t, dir)
	if _, err := s.PatchStatus(ctx, ref("clusters", "dev"), map[string]any{"phase": "Ready"}); err != nil {
		t.Fatal(err)
	}
	prod, _ := s.Get(ctx, ref("clusters", "prod"))
	prod["spec"].(map[string]any)["environment"] = "production"
	if _, err := s.Update(ctx, prod); err != nil {
		t.Fatal(err)
	}
	before, _ := s.Get(ctx, ref("clusters", "dev"))
	l, _ := s.List(ctx, domain.ListQuery{TypeRef: typeRef("clusters")})
	events := make(chan string, 10)
	go func() {
		_ = s.Watch(ctx, domain.ListQuery{TypeRef: typeRef("clusters")}, "", l.ResourceVersion, func(e domain.WatchEvent) {
			events <- e.Type + " " + e.Object.Name()
		})
	}()

	// dev moved, prod is gone from the kubeconfig, and staging is new.
	if err := s.SetDefaults("clusters", ContextClusters([]domain.ClusterCandidate{
		{Name: "dev", Server: "https://127.0.0.1:7443", Provider: "kind"},
		{Name: "staging", Server: "https://staging.example", Provider: "gke"},
	})); err != nil {
		t.Fatal(err)
	}
	var got []string
	for range 3 {
		got = append(got, <-events)
	}
	slices.Sort(got)
	if want := []string{"ADDED staging", "DELETED prod", "MODIFIED dev"}; !slices.Equal(got, want) {
		t.Errorf("events %v, want %v (prod is no context: its file is no cluster)", got, want)
	}
	dev, _ := s.Get(ctx, ref("clusters", "dev"))
	if dev.Lookup("spec", "server") != "https://127.0.0.1:7443" || dev.Lookup("status", "phase") != "Ready" ||
		dev.Metadata()["uid"] != before.Metadata()["uid"] || dev.Metadata()["generation"] != float64(2) {
		t.Errorf("dev: want the new server, its status, the same uid and the next generation, got %v", dev)
	}
	if got := names(t, s, "clusters"); !slices.Equal(got, []string{"dev", "staging"}) {
		t.Errorf("clusters %v", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "clusters", "prod.yaml")); err != nil {
		t.Errorf("prod's file is kept for when its context is back: %v", err)
	}
	if got := names(t, open(t, dir), "clusters"); !slices.Equal(got, []string{"dev", "prod"}) {
		t.Errorf("a store opened with prod's context: %v", got)
	}
	if _, err := s.Create(ctx, domain.Object{"apiVersion": domain.IDPGroup + "/" + domain.IDPVersion, "kind": "Cluster", "metadata": map[string]any{"name": "prod"}}); domain.StatusOf(err) != 422 {
		t.Errorf("a Cluster no context has: want 422, got %v", err)
	}

	// prod's context is back, and its file with it.
	if err := s.SetDefaults("clusters", ContextClusters([]domain.ClusterCandidate{
		{Name: "dev", Server: "https://127.0.0.1:7443", Provider: "kind"},
		{Name: "prod", Server: "https://prod.example", Provider: "gke"},
	})); err != nil {
		t.Fatal(err)
	}
	got = nil
	for range 2 {
		got = append(got, <-events)
	}
	slices.Sort(got)
	if want := []string{"ADDED prod", "DELETED staging"}; !slices.Equal(got, want) {
		t.Errorf("events %v, want %v", got, want)
	}
	if prod, _ = s.Get(ctx, ref("clusters", "prod")); prod.Lookup("spec", "environment") != "production" {
		t.Errorf("prod: want its file's, got %v", prod)
	}

	// prod's file deleted, its context's is back.
	if err := s.Delete(ctx, ref("clusters", "prod")); err != nil {
		t.Fatal(err)
	}
	if got := <-events; got != "MODIFIED prod" {
		t.Errorf("event %q, want MODIFIED prod", got)
	}
	if err := s.SetDefaults("clusters", nil); err != nil {
		t.Fatal(err)
	}
	if got := names(t, s, "clusters"); len(got) != 0 {
		t.Errorf("clusters %v, want none", got)
	}
}

// What changes in the folder while the store is open (by hand, or another
// process on it) is served and watched as any change, and what the store
// wrote itself is no change.
func TestStoreReload(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	dir := t.TempDir()
	s := open(t, dir)
	home, err := s.Create(ctx, page("home", "Home"))
	if err != nil {
		t.Fatal(err)
	}
	if errs := s.Reload(); len(errs) != 0 {
		t.Fatal(errs)
	}
	l, _ := s.List(ctx, domain.ListQuery{TypeRef: typeRef("pages")})
	events := make(chan string, 10)
	go func() {
		_ = s.Watch(ctx, domain.ListQuery{TypeRef: typeRef("pages")}, "", l.ResourceVersion, func(e domain.WatchEvent) {
			events <- e.Type + " " + e.Object.Name() + " " + e.Object.Lookup("spec", "title").(string)
		})
	}()
	write := func(resource, name, body string) {
		t.Helper()
		// A later mtime than the store's own write, whatever the clock's grain.
		file := filepath.Join(dir, resource, name+".yaml")
		if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		later := time.Now().Add(time.Second)
		if err := os.Chtimes(file, later, later); err != nil {
			t.Fatal(err)
		}
	}
	pageYAML := func(name, title string) string {
		return "apiVersion: portal.kubernetic.com/v1alpha1\nkind: Page\nmetadata:\n  name: " + name + "\nspec:\n  title: " + title + "\n"
	}

	write("pages", "home", pageYAML("home", "Start"))
	write("pages", "by-hand", pageYAML("by-hand", "By hand"))
	write("pages", "broken", "kind: Page\nmetadata:\n  name: other\n")
	if errs := s.Reload(); len(errs) != 1 || !strings.Contains(errs[0].Error(), "broken.yaml") {
		t.Errorf("want broken.yaml's error alone, got %v", errs)
	}
	var got []string
	for range 2 {
		got = append(got, <-events)
	}
	slices.Sort(got)
	if want := []string{"ADDED by-hand By hand", "MODIFIED home Start"}; !slices.Equal(got, want) {
		t.Errorf("events %v, want %v", got, want)
	}
	now, _ := s.Get(ctx, ref("pages", "home"))
	if now.Metadata()["uid"] != home.Metadata()["uid"] || now.Metadata()["generation"] != float64(2) {
		t.Errorf("home edited by hand: want the same uid and the next generation, got %v", now.Metadata())
	}

	// Nothing changed: no events.
	if errs := s.Reload(); len(errs) != 1 {
		t.Errorf("errors %v", errs)
	}
	if err := os.Remove(filepath.Join(dir, "pages", "broken.yaml")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(dir, "pages", "by-hand.yaml")); err != nil {
		t.Fatal(err)
	}
	if errs := s.Reload(); len(errs) != 0 {
		t.Fatal(errs)
	}
	if got := <-events; got != "DELETED by-hand By hand" {
		t.Errorf("event %q, want by-hand deleted", got)
	}

	// A Cluster's file is served while its context is there.
	write("clusters", "dev", "apiVersion: portal.kubernetic.com/v1alpha1\nkind: Cluster\nmetadata:\n  name: dev\nspec:\n  environment: staging\n")
	write("clusters", "gone", "apiVersion: portal.kubernetic.com/v1alpha1\nkind: Cluster\nmetadata:\n  name: gone\nspec:\n  environment: staging\n")
	if errs := s.Reload(); len(errs) != 0 {
		t.Fatal(errs)
	}
	if got := names(t, s, "clusters"); !slices.Equal(got, []string{"dev", "prod"}) {
		t.Errorf("clusters %v, want the contexts alone", got)
	}
	if dev, _ := s.Get(ctx, ref("clusters", "dev")); dev.Lookup("spec", "environment") != "staging" {
		t.Errorf("dev: want its file's, got %v", dev)
	}
	if err := os.Remove(filepath.Join(dir, "clusters", "dev.yaml")); err != nil {
		t.Fatal(err)
	}
	if errs := s.Reload(); len(errs) != 0 {
		t.Fatal(errs)
	}
	if dev, _ := s.Get(ctx, ref("clusters", "dev")); dev.Lookup("spec", "environment") != "development" {
		t.Errorf("dev: want its context's back, got %v", dev)
	}
	if err := s.Delete(ctx, ref("clusters", "dev")); domain.StatusOf(err) != 405 {
		t.Errorf("dev is its context's again: want delete refused, got %v", err)
	}
}

// `oc login` names a context "<namespace>/<server>/<user>": its Cluster is
// still one file, read back under that name.
func TestStoreSavesAContextWhoseNameIsNoFileName(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	name := "default/api-crc-testing:6443/kube:Admin"
	defaults := map[string][]domain.Object{"clusters": ContextClusters([]domain.ClusterCandidate{{Name: name, Server: "https://api.crc.testing:6443", Provider: "openshift"}})}
	s, err := Open(dir, types, defaults)
	if err != nil {
		t.Fatal(err)
	}
	c, err := s.Get(ctx, ref("clusters", name))
	if err != nil {
		t.Fatal(err)
	}
	c["spec"].(map[string]any)["metrics"] = map[string]any{"service": map[string]any{"namespace": "openshift-monitoring", "name": "thanos-querier"}}
	if _, err := s.Update(ctx, c); err != nil {
		t.Fatal(err)
	}
	files, _ := filepath.Glob(filepath.Join(dir, "clusters", "*"))
	if want := filepath.Join(dir, "clusters", "default%2Fapi-crc-testing%3A6443%2Fkube%3A%41dmin.yaml"); !slices.Equal(files, []string{want}) {
		t.Fatalf("files %v, want %v", files, want)
	}
	again, err := Open(dir, types, defaults)
	if err != nil {
		t.Fatal(err)
	}
	if c, _ = again.Get(ctx, ref("clusters", name)); c.Lookup("spec", "metrics", "service", "name") != "thanos-querier" {
		t.Errorf("after reopening: %v", c)
	}
	if err := again.Delete(ctx, ref("clusters", name)); err != nil {
		t.Fatal(err)
	}
	if files, _ = filepath.Glob(filepath.Join(dir, "clusters", "*")); len(files) != 0 {
		t.Errorf("after deleting: %v", files)
	}
}
