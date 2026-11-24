package kube

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const twoContexts = `
apiVersion: v1
kind: Config
current-context: a
clusters:
- name: a
  cluster: {server: https://127.0.0.1:1}
- name: b
  cluster: {server: https://127.0.0.1:2}
contexts:
- name: a
  context: {cluster: a, user: u}
- name: b
  context: {cluster: b, user: u}
users:
- name: u
  user: {token: abc}
`

func TestReloadFollowsTheKubeconfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "kubeconfig")
	write := func(s string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(s), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	reload := func(k *KubeconfigClusters, want bool) {
		t.Helper()
		if changed, err := k.Reload(); err != nil || changed != want {
			t.Fatalf("reload: changed %v %v, want %v", changed, err, want)
		}
	}
	write(twoContexts)
	k, err := NewKubeconfigContexts(path, nil, Limits{QPS: 10, Burst: 10}, nil)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := k.Client(t.Context(), "a")
	b, _ := k.Client(t.Context(), "b")
	reload(k, false)

	// b moves, a new context c, and the current one is b.
	next := twoContexts + `- name: c
  user: {token: def}
`
	next = strings.ReplaceAll(next, "https://127.0.0.1:2", "https://127.0.0.1:3")
	next = strings.ReplaceAll(next, "current-context: a", "current-context: b")
	next = strings.ReplaceAll(next, "users:", "- name: c\n  context: {cluster: a, user: c}\nusers:")
	// Half written: never applied, as the next read doesn't agree.
	write("")
	reload(k, false)
	write(next)
	reload(k, false)
	if k.CurrentContext() != "a" || len(k.Contexts()) != 2 {
		t.Fatalf("applied on the first read: current %q, contexts %v", k.CurrentContext(), k.Contexts())
	}
	reload(k, true)
	if k.CurrentContext() != "b" || len(k.Contexts()) != 3 {
		t.Errorf("current %q, contexts %v", k.CurrentContext(), k.Contexts())
	}
	if again, _ := k.Client(t.Context(), "a"); again != a {
		t.Error("a didn't change: want its client kept")
	}
	if again, _ := k.Client(t.Context(), "b"); again == b || again.Server() != "https://127.0.0.1:3" {
		t.Errorf("b moved: want a new client to its new server, got %v", again.Server())
	}
	if _, err := k.Client(t.Context(), "c"); err != nil {
		t.Errorf("c: %v", err)
	}

	write("not: [yaml")
	if _, err := k.Reload(); err == nil {
		t.Error("want an error for a kubeconfig that doesn't load")
	}
	if k.CurrentContext() != "b" {
		t.Errorf("want the kubeconfig before kept, current %q", k.CurrentContext())
	}
}

func TestReloadMergesEveryFileOfKUBECONFIG(t *testing.T) {
	dir := t.TempDir()
	first, second := filepath.Join(dir, "first"), filepath.Join(dir, "second")
	if err := os.WriteFile(first, []byte(twoContexts), 0o600); err != nil {
		t.Fatal(err)
	}
	// second isn't there yet.
	t.Setenv("KUBECONFIG", first+string(os.PathListSeparator)+second)
	k, err := NewKubeconfigContexts("", nil, Limits{QPS: 10, Burst: 10}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(k.Contexts()); n != 2 {
		t.Fatalf("contexts %v", k.Contexts())
	}
	if err := os.WriteFile(second, []byte(`
apiVersion: v1
kind: Config
clusters:
- name: c
  cluster: {server: https://127.0.0.1:3}
contexts:
- name: c
  context: {cluster: c, user: c}
users:
- name: c
  user: {token: def}
`), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, want := range []bool{false, true} {
		if changed, err := k.Reload(); err != nil || changed != want {
			t.Fatalf("reload: %v %v, want %v", changed, err, want)
		}
	}
	if n := len(k.Contexts()); n != 3 {
		t.Errorf("contexts %v, want first's two and second's c", k.Contexts())
	}
	if c, err := k.Client(t.Context(), "c"); err != nil || c.Server() != "https://127.0.0.1:3" {
		t.Errorf("c: %v", err)
	}
}
