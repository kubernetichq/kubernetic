package kube

import (
	"context"
	"sync"
	"time"
)

// discoveryTimeout bounds one discovery request, whoever waits for it.
// Clusters serving hundreds of types answer in a few seconds.
const discoveryTimeout = 30 * time.Second

// turn has one caller at a time do what takes no context, such as client-go's
// REST mapper and discovery cache, which ask the cluster holding a lock: a
// cluster that never answers would hold every caller. The zero turn is ready.
type turn struct {
	once sync.Once
	busy chan struct{}
}

// within returns what f does, or ctx's error once ctx is done: while waiting
// for its turn, f then never runs, or while f runs, which goes on (for the
// next caller, who finds what it cached) and keeps its turn until it ends. So
// however many give up, one f runs.
func within[T any](ctx context.Context, t *turn, f func() (T, error)) (T, error) {
	t.once.Do(func() { t.busy = make(chan struct{}, 1) })
	var zero T
	select {
	case t.busy <- struct{}{}:
	case <-ctx.Done():
		return zero, ctx.Err()
	}
	type result struct {
		v   T
		err error
	}
	done := make(chan result, 1)
	go func() {
		defer func() { <-t.busy }()
		v, err := f()
		done <- result{v, err}
	}()
	select {
	case r := <-done:
		return r.v, r.err
	case <-ctx.Done():
		return zero, ctx.Err()
	}
}
