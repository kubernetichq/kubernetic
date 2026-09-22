package manifests

import (
	"strings"
	"testing"
)

func TestLoad(t *testing.T) {
	b, err := Load("hub")
	if err != nil {
		t.Skipf("no seed in this build (make seed): %v", err)
	}
	if len(b.CRDs) != 7 {
		t.Errorf("want 7 CRDs, got %d", len(b.CRDs))
	}
	if len(b.Admission) != 2 {
		t.Errorf("want a policy and its binding, got %d", len(b.Admission))
	}
	kinds := map[string]int{}
	for _, o := range b.Seed {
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
}

func TestLoadRenamesTheHub(t *testing.T) {
	b, err := Load("my-hub")
	if err != nil {
		t.Skipf("no seed in this build (make seed): %v", err)
	}
	for _, o := range b.Seed {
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
