package config

import (
	"context"
	"log/slog"
	"reflect"
	"time"
)

// WatchInterval is how often Watch reads the config again. A mounted
// ConfigMap or Secret takes up to a minute to change in the pod anyway.
const WatchInterval = 10 * time.Second

// Watch loads the config every interval, as Load does (the file and the
// secret file), until ctx ends. Each valid config that differs from current
// goes to apply; once apply succeeds it is the current one. A config that
// fails to load, or that apply refuses, is logged once and the running one
// kept: a bad edit never takes the IDP down.
//
// Files are read again rather than watched for events: Kubernetes updates a
// mounted volume by swapping a symlink, which file events report unreliably.
func Watch(ctx context.Context, current Config, interval time.Duration, log *slog.Logger, apply func(Config) error) {
	t := time.NewTicker(interval)
	defer t.Stop()
	var lastErr string
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		next, err := Load()
		if err == nil && reflect.DeepEqual(next, current) {
			lastErr = ""
			continue
		}
		if err == nil {
			err = apply(next)
		}
		if err != nil {
			if err.Error() != lastErr {
				log.Error("config changed, keeping the running one", "err", err)
				lastErr = err.Error()
			}
			continue
		}
		current, lastErr = next, ""
	}
}
