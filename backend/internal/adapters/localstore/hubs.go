package localstore

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// HubResources are the IDP's types a hub's objects stand in for under the
// store's files: its screens. Clusters stay the kubeconfig's, and access is
// the store's own (everything is yours).
var HubResources = []string{"pages", "resourceviews", "resourceforms", "profiles", "themes"}

// HubInterval is how often FollowHubs reads the hubs again.
const HubInterval = 30 * time.Second

// FollowHubs serves under the store's files, until ctx ends, the screens
// (HubResources) of each of hubs: kubeconfig contexts whose cluster is the hub
// of a shared deployment, read as the kubeconfig's user there. They are the
// store's defaults, as a context's `Cluster` is: saving one writes a file in
// its place (the hub is never written), deleting that brings the hub's back.
// An object on more than one is the first hub's. A hub is read at once and
// then every interval, each read within timeout; one that fails keeps what
// was last read of it, and the error is logged once.
func (c *Clusters) FollowHubs(ctx context.Context, hubs []string, interval, timeout time.Duration, log *slog.Logger) {
	f := hubFollower{c: c, hubs: hubs, timeout: timeout, log: log, last: map[string][]domain.Object{}, errs: map[string]string{}}
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		f.read(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

type hubFollower struct {
	c       *Clusters
	hubs    []string
	timeout time.Duration
	log     *slog.Logger
	// last is what was last read, by hub and resource; errs, the error last
	// logged for each, so one that persists is logged once.
	last map[string][]domain.Object
	errs map[string]string
}

func (f *hubFollower) read(ctx context.Context) {
	for _, resource := range HubResources {
		var objs []domain.Object
		seen := map[string]bool{}
		for _, hub := range f.hubs {
			key := hub + "/" + resource
			got, err := f.list(ctx, hub, resource)
			switch {
			case err == nil:
				if f.errs[key] != "" {
					f.log.Info("hub read again", "hub", hub, "resource", resource, "objects", len(got))
				}
				f.last[key], f.errs[key] = got, ""
			case ctx.Err() != nil:
				return
			case err.Error() != f.errs[key]:
				f.log.Error("hub: keeping what was last read", "hub", hub, "resource", resource, "err", err)
				f.errs[key] = err.Error()
			}
			for _, o := range f.last[key] {
				if !seen[o.Name()] {
					seen[o.Name()] = true
					objs = append(objs, o)
				}
			}
		}
		if err := f.c.store.SetDefaults(resource, objs); err != nil {
			f.log.Error("hub: update the store", "resource", resource, "err", err)
		}
	}
}

// list is hub's objects of resource as the store serves them: what was
// saved, without what the hub's API server keeps. None when the hub doesn't
// serve the type: no IDP is installed there.
func (f *hubFollower) list(ctx context.Context, hub, resource string) ([]domain.Object, error) {
	ctx, cancel := context.WithTimeout(ctx, f.timeout)
	defer cancel()
	api, err := f.c.Fleet.Client(ctx, hub)
	if err != nil {
		return nil, err
	}
	l, err := api.List(ctx, domain.ListQuery{TypeRef: domain.TypeRef{Cluster: hub, Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: resource}})
	if domain.StatusOf(err) == 404 {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("list %s: %w", resource, err)
	}
	out := make([]domain.Object, 0, len(l.Items))
	for _, o := range l.Items {
		out = append(out, saved(o))
	}
	return out, nil
}

// saved is o as a file would hold it: its name, labels and annotations, and
// what isn't metadata, status or a field the IDP adds ($cluster...).
func saved(o domain.Object) domain.Object {
	out := domain.Object{}
	for k, v := range o {
		if k != "metadata" && k != "status" && !strings.HasPrefix(k, "$") {
			out[k] = v
		}
	}
	meta := map[string]any{"name": o.Name()}
	src := o.Metadata()
	if l, ok := src["labels"]; ok {
		meta["labels"] = l
	}
	if a, ok := src["annotations"].(map[string]any); ok {
		kept := map[string]any{}
		for k, v := range a {
			if k != "kubectl.kubernetes.io/last-applied-configuration" {
				kept[k] = v
			}
		}
		if len(kept) > 0 {
			meta["annotations"] = kept
		}
	}
	out["metadata"] = meta
	return copyOf(out)
}
