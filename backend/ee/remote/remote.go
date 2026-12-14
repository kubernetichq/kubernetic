// Copyright (c) 2026-present Harbur Cloud Solutions S.L.
// Licensed under the Kubernetic Enterprise Edition (EE) License: see ee/LICENSE.

// Package remote reaches the clusters an installation on a cluster (oidc
// mode) registers beside the hub's own: from where its `Cluster` on the hub
// says it is, while the installation's allowance admits it. Without a license
// key, that is the free allowance: 2 clusters, the hub's own included.
//
// The core reaches the hub alone; this is the kube adapter's Remote, given to
// it at startup.
package remote

import (
	"cmp"
	"context"
	"encoding/base64"
	"slices"
	"sync"
	"time"

	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/adapters/kube"
	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// FreeClusters is the free allowance: how many clusters an installation on a
// cluster reaches without a license key, the hub's own included (ee/LICENSE).
const FreeClusters = 2

// AccessOIDC is the only Cluster.spec.access.mode served so far: the cluster
// trusts the IdP, and gets the user's token as is. Agent mode is designed in
// docs/design/access-model.md.
const AccessOIDC = "oidc"

// ContactURL is where to ask for more clusters than the allowance.
const ContactURL = "https://www.kubernetic.com/pricing"

const (
	// recount is how long a count of the registered clusters is used before
	// they are listed again.
	recount = 10 * time.Second
	// recountUnknown is how soon a cluster the count doesn't know of (one
	// just registered) has them listed again.
	recountUnknown = time.Second
	// listTimeout bounds listing them.
	listTimeout = 10 * time.Second
)

// Remote reaches the clusters registered on the hub past its own, the oldest
// first, as many as its allowance admits.
type Remote struct {
	hub string
	// hubAPI lists the hub's `Cluster`s as the IDP's ServiceAccount, so every
	// one counts, whoever asks.
	hubAPI app.ClusterAPI
	limit  int
	now    func() time.Time

	mu sync.Mutex
	// read is when the count was last taken; zero before the first.
	read time.Time
	// order is the hub, then the registered clusters oldest first.
	order []string
}

var _ kube.Remote = (*Remote)(nil)

// New reaches other clusters for the hub named hub, counting its clusters
// through hubAPI: the IDP's own identity on the hub, never a user's.
func New(hub string, hubAPI app.ClusterAPI) *Remote {
	return &Remote{hub: hub, hubAPI: hubAPI, limit: FreeClusters, now: time.Now}
}

// Endpoint is where cluster's API server is, from its `Cluster` read through
// hubAPI (as the caller, whose RBAC answers first), once the allowance admits it.
func (r *Remote) Endpoint(ctx context.Context, hubAPI app.ClusterAPI, cluster string) (*rest.Config, error) {
	obj, err := hubAPI.Get(ctx, domain.ObjectRef{
		TypeRef: domain.TypeRef{Cluster: r.hub, Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: "clusters"},
		Name:    cluster,
	})
	if domain.StatusOf(err) == 404 {
		return nil, domain.NotFound("no Cluster named %s on the hub", cluster)
	}
	if err != nil {
		return nil, err
	}
	// The caller has just read it: a count that doesn't have it is taken again.
	if err := r.admits(ctx, cluster, true); err != nil {
		return nil, err
	}
	return endpointOf(obj)
}

// endpointOf is where the API server of the cluster obj registers is.
func endpointOf(obj domain.Object) (*rest.Config, error) {
	cluster := obj.Name()
	if mode, _ := obj.Lookup("spec", "access", "mode").(string); mode != "" && mode != AccessOIDC {
		return nil, domain.Unavailable("cluster %s is unreachable: its access mode %q is not supported yet, only %q", cluster, mode, AccessOIDC)
	}
	server, _ := obj.Lookup("spec", "server").(string)
	if server == "" {
		return nil, domain.Unavailable("cluster %s is unreachable: its Cluster has no spec.server", cluster)
	}
	cfg := &rest.Config{Host: server}
	// Base64 PEM, as a kubeconfig's certificate-authority-data. Without one,
	// the system's roots.
	if ca, _ := obj.Lookup("spec", "caData").(string); ca != "" {
		pem, err := base64.StdEncoding.DecodeString(ca)
		if err != nil {
			return nil, domain.Unavailable("cluster %s is unreachable: its spec.caData is not base64: %v", cluster, err)
		}
		cfg.CAData = pem
	}
	return cfg, nil
}

// Admits is nil while cluster is among the oldest registered, as many as the
// allowance admits, the hub's own counted first.
func (r *Remote) Admits(ctx context.Context, cluster string) error {
	return r.admits(ctx, cluster, false)
}

// admits is Admits; registered says cluster is known to be registered, so a
// count without it is out of date, however recent.
func (r *Remote) admits(ctx context.Context, cluster string, registered bool) error {
	order, err := r.count(ctx, cluster, registered)
	if err != nil {
		return err
	}
	i := slices.Index(order, cluster)
	switch {
	case i < 0 && registered:
		return domain.Unavailable("cluster %s is not counted yet among this installation's clusters: try again", cluster)
	case i < 0:
		return domain.NotFound("no Cluster named %s on the hub", cluster)
	case i >= r.limit:
		return domain.ClusterLimitExceeded("cluster %s is not reached: this installation reaches %d clusters without a license key, the hub's own included, "+
			"and %d are registered (the oldest are reached first). To reach more, contact us: %s", cluster, r.limit, len(order), ContactURL)
	}
	return nil
}

// License is the free allowance and how many clusters are registered against it.
func (r *Remote) License(ctx context.Context) (domain.License, error) {
	order, err := r.count(ctx, "", false)
	if err != nil {
		return domain.License{}, err
	}
	return domain.License{Free: true, Clusters: domain.ClusterAllowance{Limit: r.limit, Registered: len(order)}}, nil
}

// count is the hub, then the clusters registered on it oldest first, listed
// again once the last count is older than recount, or, when it doesn't have
// cluster, than recountUnknown (at once if cluster is registered). A failed
// list keeps the last count, if any.
func (r *Remote) count(ctx context.Context, cluster string, registered bool) ([]string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	age, known := r.now().Sub(r.read), cluster == "" || slices.Contains(r.order, cluster)
	if !r.read.IsZero() && (known && age < recount || !known && !registered && age < recountUnknown) {
		return r.order, nil
	}
	// The count is everyone's: one caller leaving doesn't end it.
	lctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), listTimeout)
	defer cancel()
	list, err := r.hubAPI.List(lctx, domain.ListQuery{TypeRef: domain.TypeRef{Cluster: r.hub, Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: "clusters"}})
	switch {
	case domain.StatusOf(err) == 404:
		// Not installed yet: no Clusters, the hub alone.
	case err != nil && r.read.IsZero():
		return nil, domain.Unavailable("the hub's clusters can't be counted: %v", err)
	case err != nil:
		return r.order, nil
	}
	r.order, r.read = Order(r.hub, list.Items), r.now()
	return r.order, nil
}

// Order is hub, then the other clusters items registers, oldest first (by
// creationTimestamp, then name): the order the allowance admits them in, so
// registering another never displaces one already reached.
func Order(hub string, items []domain.Object) []string {
	type registered struct {
		name    string
		created time.Time
	}
	others := make([]registered, 0, len(items))
	for _, o := range items {
		if o.Name() == hub {
			continue
		}
		ts, _ := o.Lookup("metadata", "creationTimestamp").(string)
		created, _ := time.Parse(time.RFC3339, ts)
		others = append(others, registered{o.Name(), created})
	}
	slices.SortFunc(others, func(a, b registered) int {
		return cmp.Or(a.created.Compare(b.created), cmp.Compare(a.name, b.name))
	})
	order := []string{hub}
	for _, o := range others {
		order = append(order, o.name)
	}
	return order
}
