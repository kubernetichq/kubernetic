package app

import (
	"context"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// hubFake is a hub that holds IDP objects by resource, serving only the
// resources it has a list for (nil: the type isn't served).
type hubFake struct {
	ClusterAPI // Calls a test doesn't expect panic.
	mu         sync.Mutex
	objects    map[string][]domain.Object
	watch      func(ctx context.Context, fn func(domain.WatchEvent)) error
}

var idpResources = map[string]string{"Page": "pages", "Profile": "profiles", "AccessPolicy": "accesspolicies", "Cluster": "clusters"}

func (h *hubFake) served(resource string) ([]domain.Object, error) {
	objs, ok := h.objects[resource]
	if !ok {
		return nil, domain.NotFound(`the server doesn't have a resource type "%s"`, resource)
	}
	return objs, nil
}

func (h *hubFake) List(_ context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	objs, err := h.served(q.Resource)
	if err != nil {
		return domain.ObjectList{}, err
	}
	out := make([]domain.Object, len(objs))
	for i, o := range objs {
		out[i] = deepCopy(o)
	}
	return domain.ObjectList{Items: out, ResourceVersion: "100"}, nil
}

func (h *hubFake) Get(_ context.Context, ref domain.ObjectRef) (domain.Object, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	objs, err := h.served(ref.Resource)
	if err != nil {
		return nil, err
	}
	for _, o := range objs {
		if o.Name() == ref.Name {
			return deepCopy(o), nil
		}
	}
	return nil, domain.NotFound("%s %q not found", ref.Resource, ref.Name)
}

func (h *hubFake) Create(_ context.Context, o domain.Object) (domain.Object, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	resource := idpResources[o.Kind()]
	objs, err := h.served(resource)
	if err != nil {
		return nil, domain.NotFound(`no matches for kind "%s"`, o.Kind())
	}
	for _, existing := range objs {
		if existing.Name() == o.Name() {
			return nil, &domain.Error{Status: 409, Reason: "AlreadyExists", Message: "exists"}
		}
	}
	for k := range o {
		if domain.IsClientField(k) {
			panic("client field " + k + " sent to the cluster")
		}
	}
	o.Metadata()["resourceVersion"] = "101"
	h.objects[resource] = append(objs, deepCopy(o))
	return o, nil
}

func (h *hubFake) Update(_ context.Context, o domain.Object) (domain.Object, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	resource := idpResources[o.Kind()]
	objs, err := h.served(resource)
	if err != nil {
		return nil, domain.NotFound(`no matches for kind "%s"`, o.Kind())
	}
	for i, existing := range objs {
		if existing.Name() == o.Name() {
			objs[i] = deepCopy(o)
			return o, nil
		}
	}
	return nil, domain.NotFound("%s %q not found", resource, o.Name())
}

func (h *hubFake) Patch(_ context.Context, ref domain.ObjectRef, _ map[string]any) (domain.Object, error) {
	return nil, domain.NotFound("%s %q not found", ref.Resource, ref.Name)
}

func (h *hubFake) Delete(_ context.Context, ref domain.ObjectRef) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	objs, err := h.served(ref.Resource)
	if err != nil {
		return err
	}
	for i, o := range objs {
		if o.Name() == ref.Name {
			h.objects[ref.Resource] = slices.Delete(objs, i, i+1)
			return nil
		}
	}
	return domain.NotFound("%s %q not found", ref.Resource, ref.Name)
}

func (h *hubFake) Watch(ctx context.Context, q domain.ListQuery, _, _ string, fn func(domain.WatchEvent)) error {
	h.mu.Lock()
	_, err := h.served(q.Resource)
	h.mu.Unlock()
	if err != nil {
		return err
	}
	if h.watch != nil {
		return h.watch(ctx, fn)
	}
	<-ctx.Done()
	return nil
}

func (h *hubFake) Discovery(context.Context) ([]domain.ResourceType, error) {
	return []domain.ResourceType{{Version: "v1", Resource: "pods", Kind: "Pod", Namespaced: true, Builtin: true}}, nil
}

func (h *hubFake) WhoAmI(context.Context) (domain.User, error) {
	return domain.User{Username: "kind-admin", Groups: []string{"system:masters"}}, nil
}

func (h *hubFake) Server() string { return "https://127.0.0.1:6443" }

type hubOnly struct{ hub *hubFake }

func (f hubOnly) Hub() string { return "hub" }
func (f hubOnly) Client(context.Context, string) (ClusterAPI, error) {
	return f.hub, nil
}

func idpObj(kind, name string, spec map[string]any) domain.Object {
	return domain.Object{"apiVersion": "portal.kubernetic.com/v1alpha1", "kind": kind, "metadata": map[string]any{"name": name}, "spec": spec}
}

func builtInsService(t *testing.T, hub *hubFake) *Service {
	t.Helper()
	crds := []domain.Object{crd("Page", "pages"), crd("Profile", "profiles"), crd("AccessPolicy", "accesspolicies"), crd("Cluster", "clusters")}
	b, err := NewBuiltIns(crds, []domain.Object{
		idpObj("Page", "home", map[string]any{"title": "Home"}),
		idpObj("Page", "studio", map[string]any{"title": "Studio"}),
		idpObj("Profile", "platform", map[string]any{"displayName": "Platform"}),
	})
	if err != nil {
		t.Fatal(err)
	}
	return NewService(hubOnly{hub}, time.Second, b)
}

func pagesRef(name string) domain.ObjectRef {
	return domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "hub", Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: "pages"}, Name: name}
}

// names lists items as name=$builtIn.
func names(items []domain.Object) []string {
	var out []string
	for _, o := range items {
		tag, _ := o[domain.BuiltInField].(string)
		out = append(out, o.Name()+"="+tag)
	}
	return out
}

func TestBuiltInsBeforeInstall(t *testing.T) {
	ctx := context.Background()
	svc := builtInsService(t, &hubFake{objects: map[string][]domain.Object{}})

	l, err := svc.List(ctx, domain.ListQuery{TypeRef: pagesRef("").TypeRef})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := names(l.Items), []string{"home=original", "studio=original"}; !slices.Equal(got, want) {
		t.Errorf("pages %v, want %v", got, want)
	}
	if rv, ok := l.ResourceVersions["hub"]; !ok || rv != "" {
		t.Errorf("want the hub at no resourceVersion, got %v", l.ResourceVersions)
	}

	clusters, err := svc.List(ctx, domain.ListQuery{TypeRef: domain.TypeRef{Cluster: "hub", Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: "clusters"}})
	if err != nil {
		t.Fatal(err)
	}
	if got := names(clusters.Items); !slices.Equal(got, []string{"hub=original"}) {
		t.Errorf("clusters %v, want the hub's own", got)
	}

	home, err := svc.Get(ctx, pagesRef("home"))
	if err != nil || home[domain.BuiltInField] != domain.BuiltInOriginal || home[domain.ClusterField] != "hub" {
		t.Errorf("get home: %v %v", home, err)
	}
	if _, err := svc.Get(ctx, pagesRef("nope")); domain.StatusOf(err) != 404 {
		t.Errorf("get unknown page: want 404, got %v", err)
	}

	types, err := svc.Discovery(ctx, "hub")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(types, func(t domain.ResourceType) bool {
		return t.Group == domain.IDPGroup && t.Resource == "pages" && t.Kind == "Page"
	}) {
		t.Errorf("discovery lacks the IDP's types: %v", types)
	}

	access, err := svc.WhoAmI(ctx)
	if err != nil || !access.Unconfigured || !slices.Equal(access.Pages, []string{"*"}) || !access.Studio {
		t.Errorf("want unconfigured access with nothing hidden, got %+v %v", access, err)
	}

	// Customizing needs the CRDs: the error says how to get them.
	_, err = svc.Update(ctx, "hub", home)
	if domain.StatusOf(err) != 404 || !strings.Contains(err.Error(), "kubernetic-portal install") {
		t.Errorf("update before install: want a 404 naming install, got %v", err)
	}
	if err := svc.Delete(ctx, pagesRef("home")); domain.StatusOf(err) != 405 {
		t.Errorf("delete an original: want it refused, got %v", err)
	}
}

func TestBuiltInsCustomized(t *testing.T) {
	ctx := context.Background()
	hub := &hubFake{objects: map[string][]domain.Object{
		"pages":          {idpObj("Page", "home", map[string]any{"title": "Our home"}), idpObj("Page", "payments", map[string]any{"title": "Payments"})},
		"profiles":       {},
		"accesspolicies": {idpObj("AccessPolicy", "admins", map[string]any{"subjects": []any{map[string]any{"kind": "Group", "name": "admins"}}})},
	}}
	svc := builtInsService(t, hub)

	l, err := svc.List(ctx, domain.ListQuery{TypeRef: pagesRef("").TypeRef})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := names(l.Items), []string{"home=customized", "payments=", "studio=original"}; !slices.Equal(got, want) {
		t.Errorf("pages %v, want %v", got, want)
	}
	if l.ResourceVersions["hub"] != "100" {
		t.Errorf("want the hub's resourceVersion, got %v", l.ResourceVersions)
	}
	home, err := svc.Get(ctx, pagesRef("home"))
	if err != nil || home[domain.BuiltInField] != domain.BuiltInCustomized {
		t.Errorf("get home: %v %v", home, err)
	}

	// Editing an original the hub doesn't hold saves the hub's copy.
	studio, err := svc.Get(ctx, pagesRef("studio"))
	if err != nil {
		t.Fatal(err)
	}
	studio["spec"] = map[string]any{"title": "Our studio"}
	saved, err := svc.Update(ctx, "hub", studio)
	if err != nil || saved[domain.BuiltInField] != domain.BuiltInCustomized {
		t.Fatalf("update an original: %v %v", saved, err)
	}
	if got, _ := hub.Get(ctx, pagesRef("studio")); got.Lookup("spec", "title") != "Our studio" {
		t.Errorf("hub's studio: %v", got)
	}
	// So is patching one.
	patched, err := svc.Patch(ctx, domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: "hub", Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: "profiles"}, Name: "platform"},
		map[string]any{"spec": map[string]any{"icon": "server"}})
	if err != nil || patched.Lookup("spec", "displayName") != "Platform" || patched.Lookup("spec", "icon") != "server" {
		t.Errorf("patch an original: %v %v", patched, err)
	}

	// Deleting the copy brings the original back; the original itself can't go.
	if err := svc.Delete(ctx, pagesRef("studio")); err != nil {
		t.Fatal(err)
	}
	back, err := svc.Get(ctx, pagesRef("studio"))
	if err != nil || back[domain.BuiltInField] != domain.BuiltInOriginal || back.Lookup("spec", "title") != "Studio" {
		t.Errorf("studio after deleting its copy: %v %v", back, err)
	}
	if err := svc.Delete(ctx, pagesRef("studio")); domain.StatusOf(err) != 405 {
		t.Errorf("delete an original: want 405, got %v", err)
	}

	access, err := svc.WhoAmI(ctx)
	if err != nil || access.Unconfigured || len(access.Pages) != 0 {
		t.Errorf("with AccessPolicies that don't name the user, want no access, got %+v %v", access, err)
	}
}

func TestBuiltInsRBACStands(t *testing.T) {
	svc := builtInsService(t, &hubFake{})
	svc.clusters = forbiddenFleet{&forbiddenHub{&hubFake{}}}
	if _, err := svc.List(context.Background(), domain.ListQuery{TypeRef: pagesRef("").TypeRef}); domain.StatusOf(err) != 403 {
		t.Errorf("a list the hub refuses: want its 403, not the originals, got %v", err)
	}
}

type forbiddenHub struct{ *hubFake }

func (f *forbiddenHub) List(context.Context, domain.ListQuery) (domain.ObjectList, error) {
	return domain.ObjectList{}, domain.Forbidden("pages.portal.kubernetic.com is forbidden")
}

type forbiddenFleet struct{ hub *forbiddenHub }

func (f forbiddenFleet) Hub() string                                        { return "hub" }
func (f forbiddenFleet) Client(context.Context, string) (ClusterAPI, error) { return f.hub, nil }

func TestBuiltInsWatch(t *testing.T) {
	events := make(chan domain.WatchEvent, 10)
	hub := &hubFake{objects: map[string][]domain.Object{"pages": {}}}
	hub.watch = func(ctx context.Context, fn func(domain.WatchEvent)) error {
		fn(domain.WatchEvent{Type: domain.Added, Object: idpObj("Page", "home", nil)})
		fn(domain.WatchEvent{Type: domain.Deleted, Object: domain.Object{"kind": "Page", "metadata": map[string]any{"name": "home", "resourceVersion": "102"}}})
		fn(domain.WatchEvent{Type: domain.Deleted, Object: domain.Object{"kind": "Page", "metadata": map[string]any{"name": "payments", "resourceVersion": "103"}}})
		<-ctx.Done()
		return nil
	}
	svc := builtInsService(t, hub)
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		_ = svc.Watch(ctx, domain.WatchQuery{ListQuery: domain.ListQuery{TypeRef: pagesRef("").TypeRef}, ResourceVersions: map[string]string{"hub": "100"}}, func(e domain.WatchEvent) { events <- e })
	}()
	defer cancel()
	var got []string
	for range 3 {
		e := <-events
		tag, _ := e.Object[domain.BuiltInField].(string)
		got = append(got, e.Type+" "+e.Object.Name()+"="+tag+"@"+e.ResourceVersion)
	}
	want := []string{"ADDED home=customized@", "MODIFIED home=original@102", "DELETED payments=@103"}
	if !slices.Equal(got, want) {
		t.Errorf("events %v, want %v", got, want)
	}
}

func TestBuiltInsWatchUntilInstalled(t *testing.T) {
	builtInsRecheck = 10 * time.Millisecond
	defer func() { builtInsRecheck = 30 * time.Second }()
	hub := &hubFake{objects: map[string][]domain.Object{}}
	svc := builtInsService(t, hub)
	done := make(chan error, 1)
	go func() {
		done <- svc.Watch(context.Background(), domain.WatchQuery{ListQuery: domain.ListQuery{TypeRef: pagesRef("").TypeRef}, ResourceVersions: map[string]string{"hub": ""}}, func(domain.WatchEvent) {})
	}()
	select {
	case err := <-done:
		t.Fatalf("the watch ended before the hub served pages: %v", err)
	case <-time.After(50 * time.Millisecond):
	}
	hub.mu.Lock()
	hub.objects["pages"] = []domain.Object{}
	hub.mu.Unlock()
	select {
	case err := <-done:
		if domain.StatusOf(err) != 410 {
			t.Fatalf("want 410 to list again once installed, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("the watch didn't notice the install")
	}
}
