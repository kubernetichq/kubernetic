package manifests

import (
	"errors"
	"io/fs"
	"slices"
	"strings"
	"testing"

	"github.com/kubernetichq/kubernetic/backend/internal/app"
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
		if o.Group() != "portal.kubernetic.com" {
			t.Errorf("seed %s %s is not an IDP resource", o.Kind(), o.Name())
		}
	}
	for _, k := range []string{"Page", "View", "Form", "AccessPolicy", "Profile", "Theme"} {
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

// What an integration adds is in a file of its own, seed/integrations/<category>/<name>.yaml:
// the files of the seed's root have Views and Forms of Kubernetes' own types and
// the portal's alone.
func TestIntegrationsApart(t *testing.T) {
	own := []string{
		"", "apps", "autoscaling", "batch", "policy", "discovery.k8s.io", "networking.k8s.io",
		"rbac.authorization.k8s.io", "storage.k8s.io", "portal.kubernetic.com",
	}
	for _, name := range []string{"views.yaml", "forms.yaml"} {
		raw, err := files.ReadFile("seed/" + name)
		if errors.Is(err, fs.ErrNotExist) {
			t.Skip("no seed in this build (make seed)")
		}
		if err != nil {
			t.Fatal(err)
		}
		objs, err := parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		for _, o := range objs {
			if group, ok := o.Lookup("spec", "target", "group").(string); ok && !slices.Contains(own, group) {
				t.Errorf("%s %s is of %s: move it from %s to its integration's file, integrations/<category>/<name>.yaml", o.Kind(), o.Name(), group, name)
			}
		}
	}
	if loose, _ := fs.Glob(files, "seed/integrations/*.yaml"); len(loose) > 0 {
		t.Errorf("%v: move each to its category's folder, integrations/<category>/", loose)
	}
	integrations, err := fs.Glob(files, "seed/integrations/*/*.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if len(integrations) == 0 {
		t.Error("no integrations in the seed")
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
		if o.Kind() != "Form" {
			continue
		}
		fields, _ := o.Lookup("spec", "fields").([]any)
		steps, _ := o.Lookup("spec", "steps").([]any)
		stepNames := map[any]bool{}
		for _, s := range steps {
			s, _ := s.(map[string]any)
			if stepNames[s["name"]] {
				t.Errorf("Form %s: two steps are named %v", o.Name(), s["name"])
			}
			stepNames[s["name"]] = true
		}
		focused := 0
		for _, f := range fields {
			f, _ := f.(map[string]any)
			// The runner puts a field naming no step in the first; the seed says where each goes.
			if step, ok := f["step"]; ok && !stepNames[step] {
				t.Errorf("Form %s: field %v is in step %v, which the form doesn't have", o.Name(), f["name"], step)
			} else if !ok && len(steps) > 0 {
				t.Errorf("Form %s: field %v names no step of the form's", o.Name(), f["name"])
			}
			if _, ok := f["default"]; ok && (f["type"] == "cluster" || f["type"] == "namespace") {
				t.Errorf("Form %s: field %v is a %v with a default; it starts at the top bar's instead", o.Name(), f["name"], f["type"])
			}
			if _, ok := f["generate"]; ok {
				if f["type"] != "text" {
					t.Errorf("Form %s: field %v is a %v with generate; only text fields take it", o.Name(), f["name"], f["type"])
				}
				if _, ok := f["default"]; ok {
					t.Errorf("Form %s: field %v has generate and a default; generate fills it", o.Name(), f["name"])
				}
				if f["autofocus"] == true {
					t.Errorf("Form %s: field %v has generate and autofocus; a generated field isn't typed", o.Name(), f["name"])
				}
			}
			if f["autofocus"] == true {
				focused++
				if f["type"] != "text" && f["type"] != "number" && f["type"] != "textarea" {
					t.Errorf("Form %s: field %v is a %v with autofocus; only text, number and textarea fields take it", o.Name(), f["name"], f["type"])
				}
			}
		}
		if focused > 1 {
			t.Errorf("Form %s: %d fields have autofocus; at most one does", o.Name(), focused)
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
