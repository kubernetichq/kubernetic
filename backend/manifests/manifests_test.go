package manifests

import (
	"slices"
	"strings"
	"testing"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/app"
)

func TestLoad(t *testing.T) {
	b, err := Load("hub")
	if err != nil {
		t.Skipf("no seed in this build (make seed): %v", err)
	}
	if len(b.CRDs) != 7 {
		t.Errorf("want 7 CRDs, got %d", len(b.CRDs))
	}
	kinds := map[string]int{}
	for _, o := range slices.Concat(b.BuiltIns, b.Seed) {
		kinds[o.Kind()]++
		if o.Group() != "idp.kubernetic.io" {
			t.Errorf("seed %s %s is not an IDP resource", o.Kind(), o.Name())
		}
	}
	for _, k := range []string{"Page", "ResourceView", "ResourceForm", "AccessPolicy", "Profile", "Theme"} {
		if kinds[k] == 0 {
			t.Errorf("no %s in the seed", k)
		}
	}
	for _, o := range b.Seed {
		if o.Kind() != "AccessPolicy" {
			t.Errorf("install would create %s %s, which is built in", o.Kind(), o.Name())
		}
	}
	// Every built-in is of a type the CRDs define, once.
	if _, err := app.NewBuiltIns(b.CRDs, b.BuiltIns); err != nil {
		t.Error(err)
	}
}

func TestLoadRenamesTheHub(t *testing.T) {
	b, err := Load("my-hub")
	if err != nil {
		t.Skipf("no seed in this build (make seed): %v", err)
	}
	for _, o := range slices.Concat(b.BuiltIns, b.Seed) {
		if s := strings.Join(flatten(o), " "); strings.Contains(s, SeedHub) {
			t.Fatalf("%s %s still names %s", o.Kind(), o.Name(), SeedHub)
		}
	}
}

func flatten(v any) []string {
	switch x := v.(type) {
	case string:
		return []string{x}
	case map[string]any:
		var out []string
		for _, e := range x {
			out = append(out, flatten(e)...)
		}
		return out
	case []any:
		var out []string
		for _, e := range x {
			out = append(out, flatten(e)...)
		}
		return out
	default:
		return nil
	}
}
