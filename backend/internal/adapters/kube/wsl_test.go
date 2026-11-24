package kube

import (
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"

	"github.com/harbur/kubernetic-portal/backend/internal/adapters/wsl"
)

const windowsKubeconfig = `apiVersion: v1
kind: Config
current-context: docker-desktop
contexts:
- name: docker-desktop
  context: {cluster: docker-desktop, user: docker-desktop}
clusters:
- name: docker-desktop
  cluster: {server: https://127.0.0.1:6443}
users:
- name: docker-desktop
  user: {token: abc}
`

const wslKubeconfig = `apiVersion: v1
kind: Config
current-context: gke
contexts:
- name: gke
  context: {cluster: gke, user: gke}
- name: docker-desktop
  context: {cluster: other, user: other}
clusters:
- name: gke
  cluster: {server: https://34.1.2.3, certificate-authority: /home/me/certs/ca.crt}
- name: kind
  cluster: {server: https://127.0.0.1:40000, certificate-authority: ca.crt}
users:
- name: gke
  user:
    exec:
      apiVersion: client.authentication.k8s.io/v1beta1
      command: gke-gcloud-auth-plugin
      args: [--flag]
      env: [{name: CLOUDSDK_CORE_PROJECT, value: p}]
- name: kind
  user: {client-key: ./key.pem, exec: {apiVersion: client.authentication.k8s.io/v1beta1, command: bin/plugin}}
`

// wslLoader has a Windows kubeconfig and a WSL distro's, the distro's files
// under a folder standing for \\wsl.localhost\Ubuntu.
func wslLoader(t *testing.T) (kubeconfigLoader, *wsl.Distro) {
	t.Helper()
	dir := t.TempDir()
	winFile := filepath.Join(dir, "windows", "config")
	d := &wsl.Distro{Name: "Ubuntu", Root: filepath.Join(dir, "wsl"), PATH: "/usr/bin", Kubeconfigs: []string{"/home/me/.kube/config", "/home/me/missing"}}
	for file, data := range map[string]string{winFile: windowsKubeconfig, d.WindowsPath("/home/me/.kube/config"): wslKubeconfig} {
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	rules := clientcmd.NewDefaultClientConfigLoadingRules()
	rules.Precedence = []string{winFile}
	return kubeconfigLoader{rules: rules, wsl: d}, d
}

func TestWSLKubeconfigMerged(t *testing.T) {
	l, d := wslLoader(t)
	raw, err := l.Load()
	if err != nil {
		t.Fatal(err)
	}
	if raw.CurrentContext != "docker-desktop" {
		t.Errorf("current context %q: Windows' kubeconfig comes first", raw.CurrentContext)
	}
	if got := raw.Contexts["docker-desktop"].Cluster; got != "docker-desktop" {
		t.Errorf("docker-desktop reaches cluster %q: Windows' wins a name both have", got)
	}
	if raw.Contexts["gke"] == nil {
		t.Fatal("no gke context from WSL's kubeconfig")
	}
	if got, want := raw.Clusters["gke"].CertificateAuthority, d.WindowsPath("/home/me/certs/ca.crt"); got != want {
		t.Errorf("gke's CA %q, want %q: a Linux path, opened through the distro's share", got, want)
	}
	if got, want := raw.Clusters["kind"].CertificateAuthority, d.WindowsPath("/home/me/.kube/ca.crt"); got != want {
		t.Errorf("kind's CA %q, want %q: relative to the kubeconfig", got, want)
	}
	if got, want := raw.AuthInfos["kind"].ClientKey, d.WindowsPath("/home/me/.kube/key.pem"); got != want {
		t.Errorf("kind's key %q, want %q", got, want)
	}
	if got := raw.AuthInfos["kind"].Exec.Command; got != "/home/me/.kube/bin/plugin" {
		t.Errorf("kind's plugin %q: a Linux path, run in WSL", got)
	}
	if got := raw.AuthInfos["gke"].Exec.Command; got != "gke-gcloud-auth-plugin" {
		t.Errorf("gke's plugin %q: found on WSL's PATH", got)
	}

	// kubeconfig.path in the distro is the one file read.
	l.rules.ExplicitPath = d.WindowsPath("/home/me/.kube/config")
	if raw, err = l.Load(); err != nil {
		t.Fatal(err)
	}
	if raw.CurrentContext != "gke" || raw.Contexts["docker-desktop"].Cluster != "other" {
		t.Errorf("with kubeconfig.path in WSL, read %v", slices.Sorted(maps.Keys(raw.Contexts)))
	}
}

func TestWSLPluginRunsInWSL(t *testing.T) {
	t.Setenv("WSLENV", "USERPROFILE/p")
	l, _ := wslLoader(t)
	raw, err := l.Load()
	if err != nil {
		t.Fatal(err)
	}
	cfg := l.forClient(*raw, "gke")
	e := cfg.AuthInfos["gke"].Exec
	if !slices.Equal(e.Args, []string{wsl.ExecCommand, "Ubuntu", "/usr/bin", "gke-gcloud-auth-plugin", "--flag"}) {
		t.Errorf("args %v: the plugin runs in the distro, through wsl-exec", e.Args)
	}
	if !slices.Contains(e.Env, clientcmdapi.ExecEnvVar{Name: "WSLENV", Value: "USERPROFILE/p:KUBERNETES_EXEC_INFO:CLOUDSDK_CORE_PROJECT"}) {
		t.Errorf("env %v: what the plugin is handed reaches WSL through WSLENV", e.Env)
	}
	if raw.AuthInfos["gke"].Exec.Command != "gke-gcloud-auth-plugin" {
		t.Error("forClient changed the kubeconfig as read")
	}
	if cfg := l.forClient(*raw, "docker-desktop"); cfg.AuthInfos["docker-desktop"].Exec != nil {
		t.Error("a Windows user runs no plugin in WSL")
	}
	if l.fromWSL(raw.AuthInfos["docker-desktop"]) != nil || l.fromWSL(raw.AuthInfos["gke"]) == nil {
		t.Error("fromWSL tells the distro's users from Windows' own")
	}
}

// An `oc login` kubeconfig in WSL, its token edited while the portal runs.
const wslTokenKubeconfig = `apiVersion: v1
kind: Config
contexts:
- name: default/api-ocp:6443/alice
  context: {cluster: api-ocp:6443, user: alice/api-ocp:6443}
clusters:
- name: api-ocp:6443
  cluster: {server: https://api.ocp.example:6443}
users:
- name: alice/api-ocp:6443
  user: {token: sha256~valid}
`

// A WSL kubeconfig edited while the portal runs reaches its clusters anew:
// the old client is dropped and retired, and Changed fires.
func TestWSLKubeconfigReloaded(t *testing.T) {
	l, d := wslLoader(t)
	file := d.WindowsPath("/home/me/.kube/config")
	if err := os.WriteFile(file, []byte(wslTokenKubeconfig), 0o600); err != nil {
		t.Fatal(err)
	}
	raw, err := l.Load()
	if err != nil {
		t.Fatal(err)
	}
	const ocp = "default/api-ocp:6443/alice"
	k := &KubeconfigClusters{raw: *raw, loading: l, limits: Limits{QPS: 10, Burst: 10}, changed: make(chan struct{}, 1), clients: map[string]*Cluster{}}
	api, err := k.Client(t.Context(), ocp)
	if err != nil {
		t.Fatal(err)
	}
	if changed, err := k.Reload(); err != nil || changed {
		t.Fatalf("nothing changed yet, got %v, %v", changed, err)
	}
	if err := os.WriteFile(file, []byte(strings.Replace(wslTokenKubeconfig, "sha256~valid", "sha256~revoked", 1)), 0o600); err != nil {
		t.Fatal(err)
	}
	if changed, _ := k.Reload(); changed {
		t.Fatal("a change counts once two reads agree on it")
	}
	if changed, err := k.Reload(); err != nil || !changed {
		t.Fatalf("want the edit in WSL's kubeconfig read, got %v, %v", changed, err)
	}
	select {
	case <-api.(*Cluster).retired:
	default:
		t.Fatal("the old client was not retired: its watches would go on with the old token")
	}
	select {
	case <-k.Changed():
	default:
		t.Fatal("Changed did not fire")
	}
	again, err := k.Client(t.Context(), ocp)
	if err != nil || again == api {
		t.Fatalf("want the cluster reached anew, got the same client: %v", err)
	}
	if got := again.(*Cluster).config.BearerToken; got != "sha256~revoked" {
		t.Fatalf("reached with token %q", got)
	}
}
