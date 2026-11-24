package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/harbur/kubernetic-portal/backend/internal/adapters/metrics"
	"github.com/harbur/kubernetic-portal/backend/internal/config"
)

// What `serve` logs as it starts, or reloads its config, never carries the
// local token: the desktop app's log is a file, and the token is what keeps
// other processes on this machine out.
func TestServingLogHasNoToken(t *testing.T) {
	dir := t.TempDir()
	kubeconfig := filepath.Join(dir, "kubeconfig")
	if err := os.WriteFile(kubeconfig, []byte(`apiVersion: v1
kind: Config
current-context: dev
clusters: [{name: dev, cluster: {server: "https://127.0.0.1:1"}}]
contexts: [{name: dev, context: {cluster: dev, user: dev}}]
users: [{name: dev, user: {token: abc}}]
`), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Parse(fmt.Appendf(nil, "kubeconfig: {path: %q, wsl: {enabled: false}}\nstore: {path: %q}\n", kubeconfig, filepath.Join(dir, "store")))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	const token = "the-local-token"
	s := &server{ctx: ctx, metrics: metrics.NewRegistry(), token: token}
	logArgs, err := s.apply(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer s.stop()
	if logged := fmt.Sprint(logArgs...); strings.Contains(logged, token) {
		t.Fatalf("the log would carry the token: %s", logged)
	}
}
