package localstore

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// hubFleet is a kubeconfig whose contexts answer lists of pages from pages,
// or with err.
type hubFleet struct {
	contexts
	pages map[string][]domain.Object
	err   map[string]error
}

func (f hubFleet) Client(_ context.Context, cluster string) (app.ClusterAPI, error) {
	return hubAPI{f: f, cluster: cluster}, nil
}

type hubAPI struct {
	app.ClusterAPI
	f       hubFleet
	cluster string
}

func (a hubAPI) List(_ context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	if err := a.f.err[a.cluster]; err != nil {
		return domain.ObjectList{}, err
	}
	if q.Resource != "pages" {
		return domain.ObjectList{}, nil
	}
	return domain.ObjectList{Items: a.f.pages[a.cluster]}, nil
}

// onHub is page as a hub's API server answers it.
func onHub(hub, name, title string) domain.Object {
	p := page(name, title)
	p["metadata"] = map[string]any{
		"name": name, "uid": "hub-uid", "resourceVersion": "42", "generation": float64(7),
		"labels":      map[string]any{"team": "platform"},
		"annotations": map[string]any{"kubectl.kubernetes.io/last-applied-configuration": "{}"},
	}
	p["status"] = map[string]any{"seen": true}
	p[domain.ClusterField] = hub
	return p
}

func title(t *testing.T, s *Store, name string) string {
	t.Helper()
	p, err := s.Get(context.Background(), ref("pages", name))
	if err != nil {
		t.Fatal(err)
	}
	v, _ := p.Lookup("spec", "title").(string)
	return v
}

func TestFollowHubsServesTheirScreensUnderTheStoresFiles(t *testing.T) {
	ctx := context.Background()
	s := open(t, t.TempDir())
	fleet := hubFleet{
		contexts: contexts{names: []string{"prod", "staging"}},
		pages: map[string][]domain.Object{
			"prod":    {onHub("prod", "apps", "Apps"), onHub("prod", "shared", "From prod")},
			"staging": {onHub("staging", "shared", "From staging"), onHub("staging", "deploys", "Deploys")},
		},
		err: map[string]error{},
	}
	c, err := NewClusters("local", s, fleet)
	if err != nil {
		t.Fatal(err)
	}
	f := hubFollower{c: c, hubs: []string{"prod", "staging"}, timeout: time.Second, log: slog.New(slog.NewTextHandler(io.Discard, nil)), last: map[string][]domain.Object{}, errs: map[string]string{}}
	f.read(ctx)

	if got := names(t, s, "pages"); !slices.Equal(slices.Sorted(slices.Values(got)), []string{"apps", "deploys", "shared"}) {
		t.Fatalf("pages %v", got)
	}
	if got := title(t, s, "shared"); got != "From prod" {
		t.Errorf("on both hubs: want the first's, got %q", got)
	}
	apps, _ := s.Get(ctx, ref("pages", "apps"))
	meta := apps.Metadata()
	if meta["uid"] == "hub-uid" || meta["resourceVersion"] == "42" || apps.Lookup("status", "seen") != nil || apps[domain.ClusterField] == "prod" {
		t.Errorf("kept what the hub's API server added: %v", apps)
	}
	if apps.Lookup("metadata", "labels", "team") != "platform" || apps.Lookup("metadata", "annotations") != nil {
		t.Errorf("want its labels, without kubectl's annotation: %v", meta)
	}
	if err := s.Delete(ctx, ref("pages", "apps")); domain.StatusOf(err) != 405 {
		t.Errorf("a hub's page isn't the store's to delete: want 405, got %v", err)
	}

	// Saving one writes the store's own copy, which the hub's changes don't touch.
	apps["spec"] = map[string]any{"title": "Mine"}
	if _, err := s.Update(ctx, apps); err != nil {
		t.Fatal(err)
	}
	fleet.pages["prod"][0] = onHub("prod", "apps", "Apps, renamed")
	f.read(ctx)
	if got := title(t, s, "apps"); got != "Mine" {
		t.Errorf("saved: want the store's copy, got %q", got)
	}
	if err := s.Delete(ctx, ref("pages", "apps")); err != nil {
		t.Fatal(err)
	}
	if got := title(t, s, "apps"); got != "Apps, renamed" {
		t.Errorf("deleted: want the hub's back, got %q", got)
	}

	// A hub that fails keeps what was read of it; one with no IDP has nothing.
	fleet.err["prod"] = errors.New("Unauthorized")
	fleet.err["staging"] = domain.NotFound("the server could not find the requested resource")
	f.read(ctx)
	if got := names(t, s, "pages"); !slices.Equal(slices.Sorted(slices.Values(got)), []string{"apps", "shared"}) {
		t.Errorf("after prod failed and staging lost its IDP: %v", got)
	}
	if f.errs["prod/pages"] != "list pages: Unauthorized" {
		t.Errorf("prod's error: %q", f.errs["prod/pages"])
	}
}
