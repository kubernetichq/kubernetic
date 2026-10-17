package app

import (
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// renameHub holds objects by resource, as the API server does, and lists them whole.
type renameHub struct {
	ClusterAPI
	objects map[string][]domain.Object
	deleted []string
}

func (h *renameHub) List(_ context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	objs, ok := h.objects[q.Resource]
	if !ok {
		return domain.ObjectList{}, domain.NotFound("no type %s", q.Resource)
	}
	return domain.ObjectList{Items: objs}, nil
}

func (h *renameHub) Create(_ context.Context, o domain.Object) (domain.Object, error) {
	resource := strings.ToLower(o.Kind()) + "s"
	for _, e := range h.objects[resource] {
		if e.Name() == o.Name() {
			return nil, &domain.Error{Status: 409, Reason: "AlreadyExists", Message: "exists"}
		}
	}
	h.objects[resource] = append(h.objects[resource], o)
	return o, nil
}

func (h *renameHub) Delete(_ context.Context, ref domain.ObjectRef) error {
	h.deleted = append(h.deleted, ref.Resource+"/"+ref.Name)
	return nil
}

func TestMoveRenamed(t *testing.T) {
	spec := map[string]any{"target": map[string]any{"group": "apps", "resource": "deployments"}}
	hub := &renameHub{objects: map[string][]domain.Object{
		"resourceviews": {
			seedObj("ResourceView", "pods", "1", 1, spec, nil),                               // An older install's copy, never edited.
			seedObj("ResourceView", "deployments", "1", 3, spec, nil),                        // Installed, then edited.
			seedObj("ResourceView", "mine", "", 2, spec, map[string]any{"team": "payments"}), // Made in the portal.
			seedObj("ResourceView", "services", "", 1, spec, nil),                            // Already moved.
		},
		"views": {seedObj("View", "services", "", 1, spec, nil)},
		// No resourceforms: the hub never had them, or they're gone already.
	}}
	var steps []string
	if err := moveRenamed(context.Background(), hub, func(s InstallStep) { steps = append(steps, s.Kind+"/"+s.Name+": "+s.Action) }); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"View/pods: not moved from resourceviews: the portal serves it",
		"View/deployments: moved from resourceviews",
		"View/mine: moved from resourceviews",
		"View/services: already a View, the one in resourceviews dropped",
		"CustomResourceDefinition/resourceviews.portal.kubernetic.io: removed: renamed views",
	}
	if !slices.Equal(steps, want) {
		t.Fatalf("steps:\n%v\nwant:\n%v", strings.Join(steps, "\n"), strings.Join(want, "\n"))
	}
	if want := []string{"customresourcedefinitions/resourceviews.portal.kubernetic.io"}; !slices.Equal(hub.deleted, want) {
		t.Errorf("deleted %v, want %v", hub.deleted, want)
	}

	moved := map[string]domain.Object{}
	for _, o := range hub.objects["views"] {
		moved[o.Name()] = o
	}
	if len(moved) != 3 {
		t.Fatalf("views %v, want services, deployments and mine", moved)
	}
	// Edited after install: still edited at generation 1, so --replace still removes it.
	installed, byInstall := installedAt(moved["deployments"])
	if !byInstall || installed == 1 {
		t.Errorf("deployments: installed-generation %v (%v), want one generation 1 isn't", installed, byInstall)
	}
	// Made in the portal: still no install's.
	if _, byInstall := installedAt(moved["mine"]); byInstall {
		t.Error("mine: an install's annotation it never had")
	}
	if moved["mine"].Labels()["team"] != "payments" || moved["mine"].Kind() != "View" || moved["mine"]["spec"] == nil {
		t.Errorf("mine: moved as %v", moved["mine"])
	}
}
