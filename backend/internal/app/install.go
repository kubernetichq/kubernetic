package app

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strconv"
	"strings"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// Bundle is what an install puts on the hub.
type Bundle struct {
	// CRDs are the IDP's CustomResourceDefinitions.
	CRDs []domain.Object
	// Admission is the policy that keeps built-in objects immutable. It goes in
	// last: once it is there, not even the installer may create built-ins.
	Admission []domain.Object
	// Seed is the IDP's starting content: Pages, ResourceViews, forms, policies.
	Seed []domain.Object
}

// InstallOptions tunes an install.
type InstallOptions struct {
	// Admin is added as a User subject of the platform-admins AccessPolicy.
	// Empty means the caller, as the hub knows them.
	Admin string
	// Replace overwrites seed resources edited since an install last wrote
	// them too. The platform-admins AccessPolicy keeps its subjects either way.
	Replace bool
}

// InstalledGeneration records the generation of a seed resource as an install
// last wrote it. Once its generation moves past that, someone has edited it.
// Absent, the install created it: generation 1.
const InstalledGeneration = domain.IDPGroup + "/installed-generation"

const builtInLabel = domain.IDPGroup + "/built-in"

// AdminPolicy is the seed AccessPolicy an install makes the admin a subject of.
const AdminPolicy = "platform-admins"

// InstallStep reports one object an install handled.
type InstallStep struct {
	Kind   string
	Name   string
	Action string
}

// Installer puts the IDP's CRDs, admission policy and seed resources on the hub.
type Installer struct {
	clusters Clusters
}

func NewInstaller(clusters Clusters) *Installer {
	return &Installer{clusters: clusters}
}

// Install applies the CRDs and the admission policy, which the IDP owns, and
// creates each seed resource and the hub's own `Cluster` if missing. Existing
// ones are brought up to date with the seed unless someone has edited them
// since, so running it again upgrades them but never undoes an admin's edits;
// `Replace` overwrites those too.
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

	types := typesOf(b.CRDs)
	seed := slices.Concat(b.Seed, []domain.Object{hubCluster(hubName, hub.Server())})
	for _, obj := range seed {
		if isAdminPolicy(obj) {
			addUserSubject(obj, admin)
		}
		action, err := installSeed(ctx, hub, types, obj, opts.Replace)
		if err != nil {
			return fmt.Errorf("install %s %s: %w", obj.Kind(), obj.Name(), err)
		}
		report(InstallStep{Kind: obj.Kind(), Name: obj.Name(), Action: action})
	}

	for _, obj := range b.Admission {
		if _, err := hub.Apply(ctx, obj); err != nil {
			return fmt.Errorf("apply %s %s: %w", obj.Kind(), obj.Name(), err)
		}
		report(InstallStep{Kind: obj.Kind(), Name: obj.Name(), Action: "applied"})
	}
	return nil
}

// installSeed creates obj, or updates it as described on Install. It returns
// what it did, for the report.
func installSeed(ctx context.Context, hub ClusterAPI, types map[string]domain.TypeRef, obj domain.Object, replace bool) (string, error) {
	setAnnotation(obj, InstalledGeneration, "1")
	_, createErr := hub.Create(ctx, obj)
	switch {
	case createErr == nil:
		return "created", nil
	case domain.StatusOf(createErr) == 409:
	case refusedBuiltIn(createErr, obj):
		// Admission runs before the API server finds the object exists, so the
		// built-ins policy refuses creating one that is already there.
	default:
		return "", createErr
	}
	t, ok := types[obj.APIVersion()+"/"+obj.Kind()]
	if !ok {
		return "", fmt.Errorf("no CustomResourceDefinition in the bundle serves %s", obj.Kind())
	}
	live, err := hub.Get(ctx, domain.ObjectRef{TypeRef: t, Namespace: obj.Namespace(), Name: obj.Name()})
	if domain.StatusOf(err) == 404 && domain.StatusOf(createErr) != 409 {
		return "", createErr
	}
	if err != nil {
		return "", err
	}
	gen := generation(live)
	edited := gen != installedGeneration(live)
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
		if refusedBuiltIn(err, live) {
			return "built-in, can't be updated once the admission policy is in place", nil
		}
		return "", err
	}
	if edited {
		return "replaced, edits discarded", nil
	}
	return "updated", nil
}

// builtInsPolicy is the ValidatingAdmissionPolicy in manifests/admission.
const builtInsPolicy = "kubernetic-idp-built-ins"

// refusedBuiltIn tells whether the built-ins policy denied a write to o: 403,
// or 422 from a policy applied before it set its reason.
func refusedBuiltIn(err error, o domain.Object) bool {
	status := domain.StatusOf(err)
	return (status == 403 || status == 422) &&
		o.Labels()[builtInLabel] == "true" &&
		strings.Contains(err.Error(), builtInsPolicy)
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

func installedGeneration(o domain.Object) int64 {
	annotations, _ := o.Metadata()["annotations"].(map[string]any)
	s, ok := annotations[InstalledGeneration].(string)
	if !ok {
		return 1
	}
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return -1 // Unreadable: treat as edited.
	}
	return n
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

// content is what the generation tracks: everything but metadata and status.
func content(o domain.Object) map[string]any {
	out := map[string]any{}
	for k, v := range o {
		if k != "metadata" && k != "status" && k != domain.ClusterField {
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
func hubCluster(name, server string) domain.Object {
	return domain.Object{
		"apiVersion": domain.IDPGroup + "/" + domain.IDPVersion,
		"kind":       "Cluster",
		"metadata":   map[string]any{"name": name},
		"spec": map[string]any{
			"displayName": name,
			"provider":    guessProvider(server),
			"region":      "unknown",
			"environment": "management",
			"server":      server,
		},
	}
}

func guessProvider(server string) string {
	switch {
	case strings.Contains(server, ".eks.amazonaws.com"):
		return "eks"
	case strings.Contains(server, ".azmk8s.io"):
		return "aks"
	case strings.Contains(server, "127.0.0.1"), strings.Contains(server, "localhost"):
		return "kind"
	default:
		// GKE endpoints are bare IPs; it is the likeliest managed provider behind one.
		return "gke"
	}
}

func addUserSubject(policy domain.Object, user string) {
	spec, _ := policy["spec"].(map[string]any)
	if spec == nil {
		return
	}
	subjects, _ := spec["subjects"].([]any)
	spec["subjects"] = append(subjects, map[string]any{"kind": "User", "name": user})
}
