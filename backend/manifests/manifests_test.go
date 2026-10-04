package manifests

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
)

func TestLoad(t *testing.T) {
	b, err := Load("hub")
	if errors.Is(err, ErrNoSeed) {
		t.Skip("no seed in this build (make seed)")
	}
	if err != nil {
		t.Fatal(err)
	}
	if len(b.CRDs) != 7 {
		t.Errorf("want 7 CRDs, got %d", len(b.CRDs))
	}
	kinds := map[string]int{}
	for _, o := range slices.Concat(b.BuiltIns, b.Seed) {
		kinds[o.Kind()]++
		if o.Group() != "portal.kubernetic.io" {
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

// A cluster or namespace field starts at the top bar's scope, never at a
// default: one naming a cluster would send whoever doesn't change it there.
// At most one field is focused when a form opens, and it takes typing.
func TestFormFields(t *testing.T) {
	b, err := Load("hub")
	if errors.Is(err, ErrNoSeed) {
		t.Skip("no seed in this build (make seed)")
	}
	if err != nil {
		t.Fatal(err)
	}
	for _, o := range b.BuiltIns {
		if o.Kind() != "ResourceForm" {
			continue
		}
		fields, _ := o.Lookup("spec", "fields").([]any)
		focused := 0
		for _, f := range fields {
			f, _ := f.(map[string]any)
			if _, ok := f["default"]; ok && (f["type"] == "cluster" || f["type"] == "namespace") {
				t.Errorf("ResourceForm %s: field %v is a %v with a default; it starts at the top bar's instead", o.Name(), f["name"], f["type"])
			}
			if _, ok := f["generate"]; ok {
				if f["type"] != "text" {
					t.Errorf("ResourceForm %s: field %v is a %v with generate; only text fields take it", o.Name(), f["name"], f["type"])
				}
				if _, ok := f["default"]; ok {
					t.Errorf("ResourceForm %s: field %v has generate and a default; generate fills it", o.Name(), f["name"])
				}
				if f["autofocus"] == true {
					t.Errorf("ResourceForm %s: field %v has generate and autofocus; a generated field isn't typed", o.Name(), f["name"])
				}
			}
			if f["autofocus"] == true {
				focused++
				if f["type"] != "text" && f["type"] != "number" && f["type"] != "textarea" {
					t.Errorf("ResourceForm %s: field %v is a %v with autofocus; only text, number and textarea fields take it", o.Name(), f["name"], f["type"])
				}
			}
		}
		if focused > 1 {
			t.Errorf("ResourceForm %s: %d fields have autofocus; at most one does", o.Name(), focused)
		}
	}
}

func TestLoadRenamesTheHub(t *testing.T) {
	b, err := Load("my-hub")
	if errors.Is(err, ErrNoSeed) {
		t.Skip("no seed in this build (make seed)")
	}
	if err != nil {
		t.Fatal(err)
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
