package app

import (
	"context"
	"fmt"
	"slices"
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
}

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
// resources are left alone, so running it again never undoes an admin's edits.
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

	seed := slices.Concat(b.Seed, []domain.Object{hubCluster(hubName, hub.Server())})
	for _, obj := range seed {
		if obj.Kind() == "AccessPolicy" && obj.Name() == AdminPolicy {
			addUserSubject(obj, admin)
		}
		action := "created"
		if _, err := hub.Create(ctx, obj); err != nil {
			if domain.StatusOf(err) != 409 {
				return fmt.Errorf("create %s %s: %w", obj.Kind(), obj.Name(), err)
			}
			action = "exists, left as is"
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
