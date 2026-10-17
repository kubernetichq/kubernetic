package app

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"reflect"
	"strconv"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// Bundle is what the IDP ships: its CRDs, the built-ins it serves itself, and
// the seed an install creates on the hub.
type Bundle struct {
	// CRDs are the IDP's CustomResourceDefinitions.
	CRDs []domain.Object
	// BuiltIns are the Pages, Views, forms, Profiles and Themes the IDP
	// serves itself (see BuiltIns). An install doesn't create them.
	BuiltIns []domain.Object
	// Seed is the hub's starting content: its AccessPolicies.
	Seed []domain.Object
}

// InstallOptions tunes an install.
type InstallOptions struct {
	// Admin is added as a User subject of the platform-admins AccessPolicy.
	// Empty means the caller, as the hub knows them.
	Admin string
	// Replace overwrites seed resources edited since an install last wrote
	// them, and removes copies of built-ins an older install created that
	// someone edited since. The platform-admins AccessPolicy keeps its
	// subjects either way.
	Replace bool
}

// InstalledGeneration records the generation of a seed resource as an install
// last wrote it. Once its generation moves past that, someone has edited it.
const InstalledGeneration = domain.IDPGroup + "/installed-generation"

// AdminPolicy is the seed AccessPolicy an install makes the admin a subject of.
const AdminPolicy = "platform-admins"

// InstallStep reports one object an install handled.
type InstallStep struct {
	Kind   string
	Name   string
	Action string
}

// Installer puts the IDP's CRDs and seed on the hub.
type Installer struct {
	clusters Clusters
}

func NewInstaller(clusters Clusters) *Installer {
	return &Installer{clusters: clusters}
}

// Install applies the CRDs, which the IDP owns, and creates each seed resource
// if missing. It doesn't register the hub: its `Cluster` is made in the UI's
// onboarding, as the admin, with what they choose (its monitoring among it). Existing ones are brought up to date
// with the seed unless someone has edited them since, so running it again
// upgrades them but never undoes an admin's edits; `Replace` overwrites those
// too.
//
// Built-ins are served by the IDP, not installed. What older installs put on
// the hub for them goes: the admission policy that kept some immutable, and
// every copy nobody edited, which would otherwise hide the IDP's own newer
// version. Edited copies stay, as customizations.
func (i *Installer) Install(ctx context.Context, b Bundle, opts InstallOptions, report func(InstallStep)) error {
	hubName := i.clusters.Hub()
	hub, err := i.clusters.Client(ctx, hubName)
	if err != nil {
		return err
	}
	admin := opts.Admin
	if admin == "" {
		user, err := hub.WhoAmI(ctx)
		if err != nil {
			return fmt.Errorf("find out who is installing (pass --admin to skip): %w", err)
		}
		admin = user.Username
	}

	for _, crd := range b.CRDs {
		if _, err := hub.Apply(ctx, crd); err != nil {
			return fmt.Errorf("apply CustomResourceDefinition %s: %w", crd.Name(), err)
		}
		report(InstallStep{Kind: crd.Kind(), Name: crd.Name(), Action: "applied"})
	}
	for _, crd := range b.CRDs {
		if err := hub.WaitEstablished(ctx, crd.Name()); err != nil {
			return fmt.Errorf("wait for CustomResourceDefinition %s: %w", crd.Name(), err)
		}
	}

	// The policy goes first: it refuses deleting the copies it guards.
	for _, l := range legacyAdmission {
		err := hub.Delete(ctx, l.ref)
		switch domain.StatusOf(err) {
		case 0:
			report(InstallStep{Kind: l.kind, Name: l.ref.Name, Action: "removed: built-ins are served by the portal now"})
		case 404:
		default:
			return fmt.Errorf("remove %s %s: %w", l.kind, l.ref.Name, err)
		}
	}

	// Before built-ins are retired: what moves is retired under its new kind.
	if err := moveRenamed(ctx, hub, report); err != nil {
		return err
	}

	types := typesOf(b.CRDs)
	for _, obj := range b.BuiltIns {
		action, err := retireCopy(ctx, hub, types, obj, opts.Replace)
		if err != nil {
			return fmt.Errorf("built-in %s %s: %w", obj.Kind(), obj.Name(), err)
		}
		if action != "" {
			report(InstallStep{Kind: obj.Kind(), Name: obj.Name(), Action: action})
		}
	}

	for _, obj := range b.Seed {
		if isAdminPolicy(obj) {
			addUserSubject(obj, admin)
		}
		action, err := installSeed(ctx, hub, types, obj, opts.Replace)
		if err != nil {
			return fmt.Errorf("install %s %s: %w", obj.Kind(), obj.Name(), err)
		}
		report(InstallStep{Kind: obj.Kind(), Name: obj.Name(), Action: action})
	}
	return nil
}

// renamedTypes are the IDP's types an older install named otherwise:
// ResourceViews and ResourceForms are Views and Forms.
var renamedTypes = []struct {
	from string
	to   domain.TypeRef
	kind string
}{
	{"resourceviews", domain.TypeRef{Group: domain.IDPGroup, Version: "v1alpha1", Resource: "views"}, "View"},
	{"resourceforms", domain.TypeRef{Group: domain.IDPGroup, Version: "v1alpha1", Resource: "forms"}, "Form"},
}

var crds = domain.TypeRef{Group: "apiextensions.k8s.io", Version: "v1", Resource: "customresourcedefinitions"}

// moveRenamed copies what the hub holds of a renamed type into its new
// kind, under the same name, then removes the old CustomResourceDefinition,
// and every object of it with it. A copy of a built-in an older install
// made and nobody edited isn't moved: the portal serves the built-in, as
// retireCopy would have it. One that was edited stays edited, so --replace
// still removes it; one made in the portal stays a customization. An object
// the new kind already holds by that name is kept.
func moveRenamed(ctx context.Context, hub ClusterAPI, report func(InstallStep)) error {
	for _, r := range renamedTypes {
		from := domain.TypeRef{Group: r.to.Group, Version: r.to.Version, Resource: r.from}
		old, err := hub.List(ctx, domain.ListQuery{TypeRef: from})
		if domain.StatusOf(err) == 404 {
			continue
		}
		if err != nil {
			return fmt.Errorf("list %s to move them to %ss: %w", r.from, r.kind, err)
		}
		for _, o := range old.Items {
			installed, byInstall := installedAt(o)
			edited := generation(o) != installed
			if byInstall && !edited {
				report(InstallStep{Kind: r.kind, Name: o.Name(), Action: "not moved from " + r.from + ": the portal serves it"})
				continue
			}
			annotations, _ := o.Metadata()["annotations"].(map[string]any)
			annotations = maps.Clone(annotations)
			if byInstall {
				// The copy starts at generation 1: an installed generation it never had keeps it edited.
				annotations[InstalledGeneration] = "0"
			}
			meta := map[string]any{"name": o.Name()}
			if len(annotations) > 0 {
				meta["annotations"] = annotations
			}
			if labels := o.Labels(); len(labels) > 0 {
				meta["labels"] = maps.Clone(labels)
			}
			moved := domain.Object{"apiVersion": r.to.Group + "/" + r.to.Version, "kind": r.kind, "metadata": meta, "spec": o["spec"]}
			_, err := hub.Create(ctx, moved)
			switch domain.StatusOf(err) {
			case 0:
				report(InstallStep{Kind: r.kind, Name: o.Name(), Action: "moved from " + r.from})
			case 409:
				report(InstallStep{Kind: r.kind, Name: o.Name(), Action: "already a " + r.kind + ", the one in " + r.from + " dropped"})
			default:
				return fmt.Errorf("move %s %s to a %s: %w", r.from, o.Name(), r.kind, err)
			}
		}
		name := r.from + "." + domain.IDPGroup
		if err := hub.Delete(ctx, domain.ObjectRef{TypeRef: crds, Name: name}); err != nil && domain.StatusOf(err) != 404 {
			return fmt.Errorf("remove CustomResourceDefinition %s: %w", name, err)
		}
		report(InstallStep{Kind: "CustomResourceDefinition", Name: name, Action: "removed: renamed " + r.to.Resource})
	}
	return nil
}

// legacyAdmission is the ValidatingAdmissionPolicy, and its binding, that
// installs put on the hub before the IDP served its built-ins itself.
var legacyAdmission = []struct {
	kind string
	ref  domain.ObjectRef
}{
	{"ValidatingAdmissionPolicyBinding", domain.ObjectRef{TypeRef: domain.TypeRef{Group: "admissionregistration.k8s.io", Version: "v1", Resource: "validatingadmissionpolicybindings"}, Name: "kubernetic-portal-built-ins"}},
	{"ValidatingAdmissionPolicy", domain.ObjectRef{TypeRef: domain.TypeRef{Group: "admissionregistration.k8s.io", Version: "v1", Resource: "validatingadmissionpolicies"}, Name: "kubernetic-portal-built-ins"}},
}

// retireCopy removes the hub's copy of a built-in when an older install
// created it and nobody edited it since, or when replace says to anyway. A
// copy made in the IDP, or edited, customizes the built-in and stays. It
// returns what it did, or "" when the hub has no copy.
func retireCopy(ctx context.Context, hub ClusterAPI, types map[string]domain.TypeRef, obj domain.Object, replace bool) (string, error) {
	t, ok := types[obj.APIVersion()+"/"+obj.Kind()]
	if !ok {
		return "", fmt.Errorf("no CustomResourceDefinition in the bundle serves %s", obj.Kind())
	}
	ref := domain.ObjectRef{TypeRef: t, Name: obj.Name()}
	live, err := hub.Get(ctx, ref)
	if domain.StatusOf(err) == 404 {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	installed, byInstall := installedAt(live)
	edited := generation(live) != installed
	switch {
	case !byInstall:
		return "customized, kept", nil
	case edited && !replace:
		return "edited since install, kept as a customization (--replace removes it)", nil
	}
	if err := hub.Delete(ctx, ref); err != nil && domain.StatusOf(err) != 404 {
		return "", err
	}
	if edited {
		return "removed, edits discarded: the portal serves it", nil
	}
	return "removed: the portal serves it", nil
}

// installSeed creates obj, or updates it as described on Install. It returns
// what it did, for the report.
func installSeed(ctx context.Context, hub ClusterAPI, types map[string]domain.TypeRef, obj domain.Object, replace bool) (string, error) {
	setAnnotation(obj, InstalledGeneration, "1")
	_, createErr := hub.Create(ctx, obj)
	switch {
	case createErr == nil:
		return "created", nil
	case domain.StatusOf(createErr) != 409:
		return "", createErr
	}
	t, ok := types[obj.APIVersion()+"/"+obj.Kind()]
	if !ok {
		return "", fmt.Errorf("no CustomResourceDefinition in the bundle serves %s", obj.Kind())
	}
	live, err := hub.Get(ctx, domain.ObjectRef{TypeRef: t, Namespace: obj.Namespace(), Name: obj.Name()})
	if err != nil {
		return "", err
	}
	gen := generation(live)
	installed, byInstall := installedAt(live)
	// Without the annotation, the install that created it predates it: generation 1.
	if !byInstall {
		installed = 1
	}
	edited := gen != installed
	if edited && !replace {
		return "edited since install, kept (--replace overwrites it)", nil
	}
	if isAdminPolicy(obj) {
		// Admins added since must not be locked out by an upgrade.
		mergeSubjects(obj, live)
	}

	// Start from the live object, so what the seed doesn't set (finalizers,
	// annotations, labels added since) survives, and take the seed's content.
	next := domain.Object{}
	for k, v := range obj {
		if k != "metadata" && k != "status" {
			next[k] = v
		}
	}
	meta := maps.Clone(live.Metadata())
	next["metadata"] = meta
	labels := maps.Clone(live.Labels())
	if labels == nil {
		labels = map[string]any{}
	}
	maps.Copy(labels, obj.Labels())
	meta["labels"] = labels

	specChanged := !sameJSON(content(next), content(live))
	if !specChanged && maps.Equal(stringsOf(labels), stringsOf(live.Labels())) {
		return "up to date", nil
	}
	if specChanged {
		// A new spec bumps the generation; record the one this update will reach.
		gen++
	}
	annotations, _ := live.Metadata()["annotations"].(map[string]any)
	annotations = maps.Clone(annotations)
	if annotations == nil {
		annotations = map[string]any{}
	}
	annotations[InstalledGeneration] = strconv.FormatInt(gen, 10)
	meta["annotations"] = annotations

	if _, err := hub.Update(ctx, next); err != nil {
		return "", err
	}
	if edited {
		return "replaced, edits discarded", nil
	}
	return "updated", nil
}

// typesOf maps each apiVersion/kind the CRDs serve to its resource.
func typesOf(crds []domain.Object) map[string]domain.TypeRef {
	out := map[string]domain.TypeRef{}
	for _, crd := range crds {
		group, _ := crd.Lookup("spec", "group").(string)
		kind, _ := crd.Lookup("spec", "names", "kind").(string)
		plural, _ := crd.Lookup("spec", "names", "plural").(string)
		versions, _ := crd.Lookup("spec", "versions").([]any)
		for _, v := range versions {
			name, _ := v.(map[string]any)["name"].(string)
			out[group+"/"+name+"/"+kind] = domain.TypeRef{Group: group, Version: name, Resource: plural}
		}
	}
	return out
}

func generation(o domain.Object) int64 {
	switch g := o.Metadata()["generation"].(type) {
	case int64:
		return g
	case int:
		return int64(g)
	case float64:
		return int64(g)
	}
	return 0
}

// installedAt is the generation an install last wrote o at, and whether an
// install wrote it at all.
func installedAt(o domain.Object) (int64, bool) {
	annotations, _ := o.Metadata()["annotations"].(map[string]any)
	s, ok := annotations[InstalledGeneration].(string)
	if !ok {
		return 0, false
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return -1, true // Unreadable: treat as edited.
	}
	return n, true
}

func setAnnotation(o domain.Object, key, value string) {
	meta := o.Metadata()
	annotations, _ := meta["annotations"].(map[string]any)
	if annotations == nil {
		annotations = map[string]any{}
		meta["annotations"] = annotations
	}
	annotations[key] = value
}

// content is what the generation tracks: everything but metadata, status and
// the fields the API adds.
func content(o domain.Object) map[string]any {
	out := map[string]any{}
	for k, v := range o {
		if k != "metadata" && k != "status" && !domain.IsClientField(k) {
			out[k] = v
		}
	}
	return out
}

// sameJSON compares values as JSON, so YAML's ints and the API's int64s agree.
func sameJSON(a, b any) bool {
	ja, errA := json.Marshal(a)
	jb, errB := json.Marshal(b)
	if errA != nil || errB != nil {
		return false
	}
	var va, vb any
	_ = json.Unmarshal(ja, &va)
	_ = json.Unmarshal(jb, &vb)
	return reflect.DeepEqual(va, vb)
}

func stringsOf(m map[string]any) map[string]string {
	out := make(map[string]string, len(m))
	for k, v := range m {
		out[k] = fmt.Sprint(v)
	}
	return out
}

func isAdminPolicy(o domain.Object) bool {
	return o.Kind() == "AccessPolicy" && o.Name() == AdminPolicy
}

// mergeSubjects adds the subjects live has to policy's, once each.
func mergeSubjects(policy, live domain.Object) {
	spec, _ := policy["spec"].(map[string]any)
	liveSubjects, _ := live.Lookup("spec", "subjects").([]any)
	if spec == nil || len(liveSubjects) == 0 {
		return
	}
	subjects, _ := spec["subjects"].([]any)
	key := func(s any) string {
		m, _ := s.(map[string]any)
		return fmt.Sprint(m["kind"], "/", m["name"])
	}
	seen := map[string]bool{}
	for _, s := range subjects {
		seen[key(s)] = true
	}
	for _, s := range liveSubjects {
		if !seen[key(s)] {
			seen[key(s)] = true
			subjects = append(subjects, s)
		}
	}
	spec["subjects"] = subjects
}

// hubCluster registers the hub itself, so it is part of the fleet.
func addUserSubject(policy domain.Object, user string) {
	spec, _ := policy["spec"].(map[string]any)
	if spec == nil {
		return
	}
	subjects, _ := spec["subjects"].([]any)
	spec["subjects"] = append(subjects, map[string]any{"kind": "User", "name": user})
}
