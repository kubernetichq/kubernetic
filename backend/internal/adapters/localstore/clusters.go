package localstore

import (
	"context"
	"fmt"
	"os/user"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// Fleet is the clusters a kubeconfig reaches: each context, by its name.
type Fleet interface {
	app.Clusters
	app.Logins
	app.Contexts
	// CurrentContext is the context kubectl would use; empty for none.
	CurrentContext() string
}

// Clusters is the fleet of the IDP run locally: the clusters of a kubeconfig,
// and in the hub's place a Store on this machine, under a name of its own.
// No cluster is the hub, and none needs anything installed. The store is no
// Kubernetes cluster: it serves the IDP's types and nothing else.
type Clusters struct {
	Fleet
	name  string
	store *Store
}

var (
	_ app.Clusters       = (*Clusters)(nil)
	_ app.Logins         = (*Clusters)(nil)
	_ app.Contexts       = (*Clusters)(nil)
	_ app.DefaultCluster = (*Clusters)(nil)
)

// NewClusters puts store in the hub's place, as name, beside fleet's clusters.
// A context of that name could never be reached, so it is an error.
func NewClusters(name string, store *Store, fleet Fleet) (*Clusters, error) {
	for _, c := range fleet.Contexts() {
		if c.Name == name {
			return nil, fmt.Errorf("the kubeconfig has a context named %q, which is the name of the local store: give the store another with store.name", name)
		}
	}
	return &Clusters{Fleet: fleet, name: name, store: store}, nil
}

// ContextClusters are the `Cluster`s a store serves for a kubeconfig's
// contexts while it has no file for them: every context is a cluster, with
// nothing to register.
func ContextClusters(contexts []domain.ClusterCandidate) []domain.Object {
	out := make([]domain.Object, 0, len(contexts))
	for _, c := range contexts {
		out = append(out, domain.Object{
			"metadata": map[string]any{"name": c.Name},
			"spec": map[string]any{
				"displayName": c.Name,
				"provider":    c.Provider,
				"region":      "unknown",
				"environment": "development",
				"server":      c.Server,
			},
		})
	}
	return out
}

// Hub is the store's name: where the IDP's own objects are.
func (c *Clusters) Hub() string { return c.name }

// DefaultCluster is the kubeconfig's current context, else its first.
func (c *Clusters) DefaultCluster() string {
	if current := c.CurrentContext(); current != "" {
		return current
	}
	if contexts := c.Contexts(); len(contexts) > 0 {
		return contexts[0].Name
	}
	return ""
}

func (c *Clusters) Client(ctx context.Context, cluster string) (app.ClusterAPI, error) {
	if cluster == c.name {
		return api{c.store}, nil
	}
	return c.Fleet.Client(ctx, cluster)
}

// api is the store as a cluster's API: the IDP's types, and nothing a
// Kubernetes cluster has.
type api struct{ *Store }

var _ app.ClusterAPI = api{}

// WhoAmI is whoever runs the IDP: the store is theirs.
func (a api) WhoAmI(context.Context) (domain.User, error) {
	name := "local"
	if u, err := user.Current(); err == nil && u.Username != "" {
		name = u.Username
	}
	return domain.User{Username: name, DisplayName: name, Groups: []string{}}, nil
}

// CanI allows everything the store serves.
func (a api) CanI(_ context.Context, _ string, ref domain.ObjectRef, _ string) (bool, error) {
	_, err := a.typeOf(ref.Resource)
	return ref.Group == domain.IDPGroup && err == nil, nil
}

func (a api) Discovery(context.Context) ([]domain.ResourceType, error) {
	out := make([]domain.ResourceType, 0, len(a.types))
	for _, t := range a.types {
		out = append(out, t)
	}
	return out, nil
}

func (a api) List(ctx context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	if err := a.serves(q.Group, q.Resource); err != nil {
		return domain.ObjectList{}, err
	}
	return a.Store.List(ctx, q)
}

func (a api) Watch(ctx context.Context, q domain.ListQuery, name, resourceVersion string, fn func(domain.WatchEvent)) error {
	if err := a.serves(q.Group, q.Resource); err != nil {
		return err
	}
	return a.Store.Watch(ctx, q, name, resourceVersion, fn)
}

func (a api) Get(ctx context.Context, ref domain.ObjectRef) (domain.Object, error) {
	if err := a.serves(ref.Group, ref.Resource); err != nil {
		return nil, err
	}
	return a.Store.Get(ctx, ref)
}

func (a api) Patch(ctx context.Context, ref domain.ObjectRef, patch map[string]any) (domain.Object, error) {
	if err := a.serves(ref.Group, ref.Resource); err != nil {
		return nil, err
	}
	return a.Store.Patch(ctx, ref, patch)
}

func (a api) Delete(ctx context.Context, ref domain.ObjectRef) error {
	if err := a.serves(ref.Group, ref.Resource); err != nil {
		return err
	}
	return a.Store.Delete(ctx, ref)
}

func (a api) PatchStatus(ctx context.Context, ref domain.ObjectRef, status map[string]any) error {
	if err := a.serves(ref.Group, ref.Resource); err != nil {
		return err
	}
	return a.Store.PatchStatus(ctx, ref, status)
}

// serves is a 404 for a type of another group: the store is no cluster.
func (a api) serves(group, resource string) error {
	if group != domain.IDPGroup {
		what := resource
		if group != "" {
			what += "." + group
		}
		return domain.NotFound(`the local store doesn't have a resource type "%s": it holds the portal's own objects, and is not a Kubernetes cluster`, what)
	}
	return nil
}

func (a api) notACluster() error {
	return domain.NotFound("the local store holds the portal's own objects, and is not a Kubernetes cluster")
}

func (a api) Logs(context.Context, domain.ObjectRef, string, int) ([]string, error) {
	return nil, a.notACluster()
}

func (a api) FollowLogs(context.Context, domain.ObjectRef, string, time.Time, int, func(string)) error {
	return a.notACluster()
}

func (a api) Exec(context.Context, domain.ObjectRef, string, []string, domain.ExecStreams) (int, error) {
	return 0, a.notACluster()
}

func (a api) ProxyGet(context.Context, domain.ServiceRef, string, map[string]string) ([]byte, error) {
	return nil, a.notACluster()
}

func (a api) Probe(context.Context) (domain.ClusterProbe, error) {
	return domain.ClusterProbe{}, a.notACluster()
}

// WaitEstablished has nothing to wait for: the store's types are always served.
func (a api) WaitEstablished(context.Context, string) error { return nil }

// Server is empty: the store has no API server.
func (a api) Server() string { return "" }
