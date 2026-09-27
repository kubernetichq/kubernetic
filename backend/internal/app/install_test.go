package app

import (
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

func TestInstall(t *testing.T) {
	v1 := map[string]any{"title": "v1"}
	v2 := map[string]any{"title": "v2"}
	subjects := func(names ...string) map[string]any {
		var out []any
		for _, n := range names {
			out = append(out, map[string]any{"kind": "User", "name": n})
		}
		return map[string]any{"subjects": out}
	}
	live := func() map[string][]domain.Object {
		return map[string][]domain.Object{
			// What an older install left: built-ins it created, behind its admission policy.
			"Page": {
				seedObj("Page", "home", "1", 1, v1, nil),   // Installed, never edited.
				seedObj("Page", "edited", "1", 2, v1, nil), // Installed, then edited.
				seedObj("Page", "mine", "", 1, v1, nil),    // Customized in the portal: no install wrote it.
			},
			"ValidatingAdmissionPolicy":        {obj("ValidatingAdmissionPolicy", "", "kubernetic-portal-built-ins")},
			"ValidatingAdmissionPolicyBinding": {obj("ValidatingAdmissionPolicyBinding", "", "kubernetic-portal-built-ins")},
			"AccessPolicy": {
				seedObj("AccessPolicy", AdminPolicy, "", 4, subjects("sam@example.com"), nil), // Edited after install.
				seedObj("AccessPolicy", "old", "1", 1, v1, nil),                               // Installed by an older version, never edited.
				seedObj("AccessPolicy", "upgraded", "3", 3, v1, nil),                          // Upgraded by an install before, not edited since.
			},
		}
	}
	bundle := func() Bundle {
		return Bundle{
			CRDs: []domain.Object{crd("Page", "pages"), crd("AccessPolicy", "accesspolicies"), crd("Cluster", "clusters")},
			BuiltIns: []domain.Object{
				seedObj("Page", "home", "", 0, v2, nil),
				seedObj("Page", "edited", "", 0, v2, nil),
				seedObj("Page", "mine", "", 0, v2, nil),
				seedObj("Page", "studio", "", 0, v2, nil), // Not on the hub: nothing to do.
			},
			Seed: []domain.Object{
				seedObj("AccessPolicy", AdminPolicy, "", 0, subjects(), nil),
				seedObj("AccessPolicy", "old", "", 0, v2, nil),
				seedObj("AccessPolicy", "upgraded", "", 0, v2, nil),
				seedObj("AccessPolicy", "developers", "", 0, v2, nil),
			},
		}
	}
	tests := []struct {
		name    string
		replace bool
		want    []string
		deleted []string
	}{
		{"default", false, []string{
			"ValidatingAdmissionPolicyBinding/kubernetic-portal-built-ins: removed: built-ins are served by the portal now",
			"ValidatingAdmissionPolicy/kubernetic-portal-built-ins: removed: built-ins are served by the portal now",
			"Page/home: removed: the portal serves it",
			"Page/edited: edited since install, kept as a customization (--replace removes it)",
			"Page/mine: customized, kept",
			"AccessPolicy/platform-admins: edited since install, kept (--replace overwrites it)",
			"AccessPolicy/old: updated",
			"AccessPolicy/upgraded: updated",
			"AccessPolicy/developers: created",
		}, []string{"ValidatingAdmissionPolicyBinding/kubernetic-portal-built-ins", "ValidatingAdmissionPolicy/kubernetic-portal-built-ins", "Page/home"}},
		{"replace", true, []string{
			"ValidatingAdmissionPolicyBinding/kubernetic-portal-built-ins: removed: built-ins are served by the portal now",
			"ValidatingAdmissionPolicy/kubernetic-portal-built-ins: removed: built-ins are served by the portal now",
			"Page/home: removed: the portal serves it",
			"Page/edited: removed, edits discarded: the portal serves it",
			"Page/mine: customized, kept",
			"AccessPolicy/platform-admins: replaced, edits discarded",
			"AccessPolicy/old: updated",
			"AccessPolicy/upgraded: updated",
			"AccessPolicy/developers: created",
		}, []string{"ValidatingAdmissionPolicyBinding/kubernetic-portal-built-ins", "ValidatingAdmissionPolicy/kubernetic-portal-built-ins", "Page/home", "Page/edited"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			hub := &fakeCluster{user: domain.User{Username: "dana@example.com"}, objects: live()}
			clusters := &fakeClusters{hub: "hub", clusters: map[string]*fakeCluster{"hub": hub}}
			var steps []string
			record := func(s InstallStep) {
				if s.Kind != "CustomResourceDefinition" {
					steps = append(steps, s.Kind+"/"+s.Name+": "+s.Action)
				}
			}
			if err := NewInstaller(clusters).Install(context.Background(), bundle(), InstallOptions{Replace: tt.replace}, record); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(steps, tt.want) {
				t.Fatalf("steps:\n%v\nwant:\n%v", strings.Join(steps, "\n"), strings.Join(tt.want, "\n"))
			}
			if !slices.Equal(hub.deleted, tt.deleted) {
				t.Errorf("deleted %v, want %v", hub.deleted, tt.deleted)
			}

			// Install's own writes are not edits: running it again finds everything as it left it.
			steps = nil
			if err := NewInstaller(clusters).Install(context.Background(), bundle(), InstallOptions{}, record); err != nil {
				t.Fatal(err)
			}
			var again []string
			for _, s := range steps {
				if !strings.HasSuffix(s, ": up to date") {
					again = append(again, s)
				}
			}
			wantAgain := []string{"Page/mine: customized, kept"}
			if !tt.replace {
				wantAgain = []string{
					"Page/edited: edited since install, kept as a customization (--replace removes it)",
					"Page/mine: customized, kept",
					"AccessPolicy/platform-admins: edited since install, kept (--replace overwrites it)",
				}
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
					if got := o.Lookup("spec", "subjects").([]any); len(got) != 2 {
						t.Errorf("platform-admins must keep sam and add dana, got %v", got)
					}
				}
			}
		})
	}
}
