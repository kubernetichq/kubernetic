package app

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// watchResumeDelay spaces out resuming a watch the API server keeps closing
// straight away, so a misbehaving cluster can't spin the IDP.
const watchResumeDelay = time.Second

// Watch streams the changes to what a list returned, in every cluster of
// q.ResourceVersions, from the version the list returned there, as the caller.
// Events go to emit tagged with their cluster; bookmarks tell how far a
// cluster has come. When the API server closes a stream, as it does every few
// minutes, Watch resumes it from the last version seen. It runs until ctx ends
// (returning nil) or one cluster's watch fails, which ends them all: the
// caller lists again, from a 410 when the version is too old, or falls back to
// listing on an interval, from a 403 when it may list but not watch.
func (s *Service) Watch(ctx context.Context, q domain.WatchQuery, emit func(domain.WatchEvent)) error {
	if len(q.ResourceVersions) == 0 {
		return domain.BadRequest("resourceVersions is required: watch what a list returned, from the versions it returned")
	}
	clients := map[string]ClusterAPI{}
	for cluster := range q.ResourceVersions {
		if cluster != q.Cluster && !(strings.Contains(q.Cluster, "*") && domain.Glob(q.Cluster, cluster)) {
			return domain.BadRequest("cluster %s is not in %s", cluster, q.Cluster)
		}
		c, err := s.clusters.Client(ctx, cluster)
		if err != nil {
			return err
		}
		clients[cluster] = c
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		mu    sync.Mutex
		first error
		wg    sync.WaitGroup
	)
	send := func(e domain.WatchEvent) {
		mu.Lock()
		defer mu.Unlock()
		if ctx.Err() == nil {
			emit(e)
		}
	}
	for cluster, c := range clients {
		wg.Go(func() {
			err := s.watchOne(ctx, c, cluster, q, send)
			if err == nil || ctx.Err() != nil {
				return
			}
			mu.Lock()
			if first == nil {
				first = err
			}
			mu.Unlock()
			cancel()
		})
	}
	wg.Wait()
	return first
}

// watchOne watches one cluster, resuming whenever the API server closes the stream.
func (s *Service) watchOne(ctx context.Context, c ClusterAPI, cluster string, q domain.WatchQuery, emit func(domain.WatchEvent)) error {
	one := q.ListQuery
	one.Cluster = cluster
	rv := q.ResourceVersions[cluster]
	builtIn := s.isBuiltInType(one.TypeRef)
	send := func(e domain.WatchEvent) {
		e.Cluster = cluster
		if e.Object != nil {
			e.Object[domain.ClusterField] = cluster
			if v, _ := e.Object.Metadata()["resourceVersion"].(string); v != "" {
				e.ResourceVersion = v
			}
		}
		if e.ResourceVersion != "" {
			rv = e.ResourceVersion
		}
		if builtIn {
			e = s.builtInEvent(one.Resource, e)
		}
		emit(e)
	}
	for first := true; ; first = false {
		// Resumed on what reaches the cluster now: after a sign-in or a
		// kubeconfig change, never the credentials it started with.
		if !first {
			var err error
			if c, err = s.clusters.Client(ctx, cluster); err != nil {
				return err
			}
		}
		started := time.Now()
		err := c.Watch(ctx, one, q.Name, rv, send)
		if builtIn && domain.StatusOf(err) == 404 {
			// The hub doesn't serve the type: what was listed are the originals.
			return s.awaitServed(ctx, c, one)
		}
		if q.Name != "" && rv != "" && !builtIn && domain.StatusOf(err) == 410 {
			// One object is watched from its own version, which is when it
			// last changed: one that hasn't in a while is older than the API
			// server remembers. Its caller would only get it again, at that
			// same version, and fail again. Catch up from it as it is now
			// instead, and watch from now.
			if err = catchUp(ctx, c, domain.ObjectRef{TypeRef: one.TypeRef, Namespace: one.Namespace, Name: q.Name, MetadataOnly: one.MetadataOnly}, rv, send); err != nil || ctx.Err() != nil {
				return err
			}
			rv = ""
			continue
		}
		if err != nil && ctx.Err() == nil {
			slog.Info("watch failed", "cluster", cluster, "resource", one.Resource, "namespace", one.Namespace, "err", err)
		}
		if err != nil || ctx.Err() != nil {
			return err
		}
		if time.Since(started) < watchResumeDelay {
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(watchResumeDelay):
			}
		}
	}
}

// catchUp sends what changed of ref since version rv, read as it is now: a
// MODIFIED if it changed, a DELETED if it is gone, when it waits for ctx to
// end, there being nothing more to watch. A watch from "" carries on from
// now (a cluster sends the object again first, as ADDED).
func catchUp(ctx context.Context, c ClusterAPI, ref domain.ObjectRef, rv string, send func(domain.WatchEvent)) error {
	obj, err := c.Get(ctx, ref)
	if domain.StatusOf(err) == 404 {
		send(domain.WatchEvent{Type: domain.Deleted})
		<-ctx.Done()
		return nil
	}
	if err != nil {
		return err
	}
	if v, _ := obj.Metadata()["resourceVersion"].(string); v != rv {
		send(domain.WatchEvent{Type: domain.Modified, Object: obj})
	}
	return nil
}
