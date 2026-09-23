package app

import (
	"context"
	"strings"
	"sync"
	"time"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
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
	for {
		started := time.Now()
		err := c.Watch(ctx, one, q.Name, rv, func(e domain.WatchEvent) {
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
		})
		if builtIn && domain.StatusOf(err) == 404 {
			// The hub doesn't serve the type: what was listed are the originals.
			return s.awaitServed(ctx, c, one)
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
