package app

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"k8s.io/apimachinery/pkg/labels"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// BuiltIns are the IDP objects that ship with it: its Pages, Views,
// Forms, Profiles and Themes. The IDP serves them on the hub as if the
// hub held them, so it comes fully furnished with nothing installed. An object
// of the same type and name on the hub replaces one, customizing it; deleting
// that brings the original back. Originals can't be deleted, only replaced.
//
// Two more things stand in only while the hub has nothing of its own: the
// hub's `Cluster` while the hub doesn't serve Clusters, and open access while
// it has no AccessPolicies (see WhoAmI).
type BuiltIns struct {
	// types are the IDP's own, from its CRDs, by resource.
	types map[string]domain.ResourceType
	// objects are the originals, by resource, sorted by name.
	objects map[string][]domain.Object
}

// NewBuiltIns indexes the originals by the types crds define. An object of a
// type they don't define is a build error.
func NewBuiltIns(crds, objects []domain.Object) (*BuiltIns, error) {
	b := &BuiltIns{types: map[string]domain.ResourceType{}, objects: map[string][]domain.Object{}}
	byKind := map[string]string{}
	for _, crd := range crds {
		t := crdType(crd)
		b.types[t.Resource] = t
		byKind[t.Group+"/"+t.Version+"/"+t.Kind] = t.Resource
	}
	for _, o := range objects {
		resource, ok := byKind[o.APIVersion()+"/"+o.Kind()]
		if !ok {
			return nil, fmt.Errorf("built-in %s %s: no CustomResourceDefinition serves it", o.Kind(), o.Name())
		}
		if _, dup := b.find(resource, o.Name()); dup {
			return nil, fmt.Errorf("built-in %s %s: defined twice", o.Kind(), o.Name())
		}
		b.objects[resource] = append(b.objects[resource], o)
	}
	for _, objs := range b.objects {
		slices.SortFunc(objs, func(a, b domain.Object) int { return strings.Compare(a.Name(), b.Name()) })
	}
	return b, nil
}

// Types are the IDP's own resource types.
func (b *BuiltIns) Types() []domain.ResourceType {
	out := make([]domain.ResourceType, 0, len(b.types))
	for _, t := range b.types {
		out = append(out, t)
	}
	slices.SortFunc(out, func(a, b domain.ResourceType) int { return strings.Compare(a.Resource, b.Resource) })
	return out
}

func (b *BuiltIns) find(resource, name string) (domain.Object, bool) {
	for _, o := range b.objects[resource] {
		if o.Name() == name {
			return o, true
		}
	}
	return nil, false
}

// original is a copy of the named original, tagged as one, on cluster.
func (b *BuiltIns) original(resource, name, cluster string) (domain.Object, bool) {
	o, ok := b.find(resource, name)
	if !ok {
		return nil, false
	}
	c := deepCopy(o)
	c[domain.ClusterField] = cluster
	c[domain.BuiltInField] = domain.BuiltInOriginal
	return c, true
}

// isBuiltInType tells whether t is one of the IDP's own types on the hub: the
// ones BuiltIns take part in.
func (s *Service) isBuiltInType(t domain.TypeRef) bool {
	if s.builtIns == nil || t.Cluster != s.Hub() || t.Group != domain.IDPGroup || t.Version != domain.IDPVersion {
		return false
	}
	_, ok := s.builtIns.types[t.Resource]
	return ok
}

// withBuiltIns completes what the hub listed (l, or err) with the originals it
// doesn't replace. When the hub doesn't serve the type, the originals are all
// there is, at no resourceVersion. Any other error stands: when RBAC refuses
// the list, the IDP doesn't answer in its place.
func (s *Service) withBuiltIns(c ClusterAPI, q domain.ListQuery, l domain.ObjectList, err error) (domain.ObjectList, error) {
	served := err == nil
	if !served && domain.StatusOf(err) != 404 {
		return l, err
	}
	sel, selErr := labels.Parse(q.LabelSelector)
	if selErr != nil {
		return l, domain.BadRequest("labelSelector: %v", selErr)
	}
	if !served {
		l = domain.ObjectList{}
		if q.Resource == "clusters" {
			l.Items = append(l.Items, s.hubCluster(c))
		}
	}
	replaced := map[string]bool{}
	for _, o := range l.Items {
		if _, ok := s.builtIns.find(q.Resource, o.Name()); ok {
			o[domain.BuiltInField] = domain.BuiltInCustomized
			replaced[o.Name()] = true
		}
	}
	for _, o := range s.builtIns.objects[q.Resource] {
		if replaced[o.Name()] || (q.Name != "" && o.Name() != q.Name) || !sel.Matches(labels.Set(stringsOf(o.Labels()))) {
			continue
		}
		orig, _ := s.builtIns.original(q.Resource, o.Name(), q.Cluster)
		l.Items = append(l.Items, orig)
	}
	return l, nil
}

// hubCluster stands in for the hub's own `Cluster` while the hub doesn't serve
// Clusters, so the fleet has its one member before anything is installed.
func (s *Service) hubCluster(c ClusterAPI) domain.Object {
	return domain.Object{
		"apiVersion": domain.IDPGroup + "/" + domain.IDPVersion,
		"kind":       "Cluster",
		"metadata":   map[string]any{"name": s.Hub()},
		"spec": map[string]any{
			"displayName": s.Hub(),
			"provider":    domain.GuessProvider(c.Server()),
			"region":      "unknown",
			"environment": "management",
			"server":      c.Server(),
		},
		domain.ClusterField: s.Hub(),
		domain.BuiltInField: domain.BuiltInOriginal,
	}
}

// getBuiltIn answers a get of one of the IDP's types on the hub from what the
// hub answered (obj, or err): the hub's object tagged when it replaces an
// original, else the original.
func (s *Service) getBuiltIn(ctx context.Context, c ClusterAPI, ref domain.ObjectRef, obj domain.Object, err error) (domain.Object, error) {
	if err == nil {
		if _, ok := s.builtIns.find(ref.Resource, ref.Name); ok {
			obj[domain.BuiltInField] = domain.BuiltInCustomized
		}
		return obj, nil
	}
	if domain.StatusOf(err) != 404 {
		return nil, err
	}
	if orig, ok := s.builtIns.original(ref.Resource, ref.Name, ref.Cluster); ok {
		return orig, nil
	}
	if ref.Resource == "clusters" && ref.Name == s.Hub() {
		// Only while the hub doesn't serve Clusters, as in a list.
		if _, listErr := c.List(ctx, domain.ListQuery{TypeRef: ref.TypeRef}); domain.StatusOf(listErr) == 404 {
			return s.hubCluster(c), nil
		}
	}
	return nil, err
}

// customize saves obj on the hub in place of the original it edits: an update
// or patch of an original the hub doesn't hold creates the hub's copy.
func (s *Service) customize(ctx context.Context, c ClusterAPI, obj domain.Object) (domain.Object, error) {
	meta := obj.Metadata()
	for _, k := range []string{"resourceVersion", "uid", "creationTimestamp", "generation", "managedFields"} {
		delete(meta, k)
	}
	return s.createOnHub(ctx, c, obj)
}

// createOnHub creates one of the IDP's objects on the hub, saying what to do
// when the hub doesn't serve its type yet.
func (s *Service) createOnHub(ctx context.Context, c ClusterAPI, obj domain.Object) (domain.Object, error) {
	created, err := c.Create(ctx, obj)
	if domain.StatusOf(err) == 404 {
		return nil, domain.NotFound("the hub doesn't serve %s yet, so it can't hold customizations or new ones: run `kubernetic install` to add the portal's CustomResourceDefinitions (%v)", obj.Kind()+"s", err)
	}
	return created, err
}

// tagCustomized tags obj, just written to the hub, when it replaces an original.
func (s *Service) tagCustomized(resource string, obj domain.Object) domain.Object {
	if _, ok := s.builtIns.find(resource, obj.Name()); ok {
		obj[domain.BuiltInField] = domain.BuiltInCustomized
	}
	return obj
}

// builtInEvent is a watch event on the hub as the API shows it: a replaced
// original tagged customized, and deleting the replacement brings the
// original back (MODIFIED), since it never went away.
func (s *Service) builtInEvent(resource string, e domain.WatchEvent) domain.WatchEvent {
	if e.Object == nil {
		return e
	}
	if e.Type != domain.Deleted {
		s.tagCustomized(resource, e.Object)
		return e
	}
	if orig, ok := s.builtIns.original(resource, e.Object.Name(), e.Cluster); ok {
		return domain.WatchEvent{Type: domain.Modified, Cluster: e.Cluster, Object: orig, ResourceVersion: e.ResourceVersion}
	}
	return e
}

// builtInsRecheck is how often a watch of a type the hub doesn't serve looks
// again: nothing changes until it does, when the caller must list again.
var builtInsRecheck = 30 * time.Second

// awaitServed stands in for watching one of the IDP's types the hub doesn't
// serve: the originals never change, so it waits until the hub serves the
// type (the IDP was installed) and ends with a 410, for the caller to list
// again. It returns nil when ctx ends first.
func (s *Service) awaitServed(ctx context.Context, c ClusterAPI, q domain.ListQuery) error {
	t := time.NewTicker(builtInsRecheck)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
		}
		_, err := c.List(ctx, q)
		switch {
		case err == nil:
			return domain.Expired("the hub serves %s now: list them again", q.Resource)
		case domain.StatusOf(err) != 404:
			return err
		}
	}
}

// crdType is the resource type a CustomResourceDefinition serves, at its storage version.
func crdType(crd domain.Object) domain.ResourceType {
	str := func(path ...string) string { s, _ := crd.Lookup(path...).(string); return s }
	strs := func(path ...string) []string {
		var out []string
		l, _ := crd.Lookup(path...).([]any)
		for _, v := range l {
			if s, ok := v.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	t := domain.ResourceType{
		Group:      str("spec", "group"),
		Resource:   str("spec", "names", "plural"),
		Kind:       str("spec", "names", "kind"),
		Namespaced: str("spec", "scope") == "Namespaced",
		ShortNames: strs("spec", "names", "shortNames"),
		Categories: strs("spec", "names", "categories"),
	}
	versions, _ := crd.Lookup("spec", "versions").([]any)
	for _, v := range versions {
		m, _ := v.(map[string]any)
		if t.Version != "" && m["storage"] != true {
			continue
		}
		t.Version, _ = m["name"].(string)
		t.PrinterColumns = nil
		cols, _ := m["additionalPrinterColumns"].([]any)
		for _, col := range cols {
			var pc domain.PrinterColumn
			if raw, err := json.Marshal(col); err == nil && json.Unmarshal(raw, &pc) == nil {
				t.PrinterColumns = append(t.PrinterColumns, pc)
			}
		}
	}
	return t
}

// deepCopy copies o through JSON, so no caller shares the originals' maps.
func deepCopy(o domain.Object) domain.Object {
	raw, err := json.Marshal(o)
	if err != nil {
		panic(err) // Parsed from YAML: always JSON-able.
	}
	var out domain.Object
	_ = json.Unmarshal(raw, &out)
	return out
}

// mergePatch applies a JSON merge patch (RFC 7386) to target.
func mergePatch(target any, patch any) any {
	p, ok := patch.(map[string]any)
	if !ok {
		return patch
	}
	t, ok := target.(map[string]any)
	if !ok {
		t = map[string]any{}
	}
	for k, v := range p {
		if v == nil {
			delete(t, k)
			continue
		}
		t[k] = mergePatch(t[k], v)
	}
	return t
}
