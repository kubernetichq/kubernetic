package kube

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// A kubeconfig whose hub user signs in through a credential plugin that
// always fails, as gke-gcloud-auth-plugin does once your gcloud login expires.
const expiredKubeconfig = `
apiVersion: v1
kind: Config
current-context: hub-context
clusters:
- name: hub
  cluster:
    server: https://127.0.0.1:1
contexts:
- name: hub-context
  context: {cluster: hub, user: expired}
- name: static
  context: {cluster: hub, user: token}
users:
- name: expired
  user:
    exec:
      apiVersion: client.authentication.k8s.io/v1
      command: "false"
      interactiveMode: Never
- name: token
  user:
    token: abc
`

func expiredClusters(t *testing.T, logins LoginCommands) *KubeconfigClusters {
	t.Helper()
	path := filepath.Join(t.TempDir(), "kubeconfig")
	if err := os.WriteFile(path, []byte(expiredKubeconfig), 0o600); err != nil {
		t.Fatal(err)
	}
	k, err := NewKubeconfigClusters("hub", path, nil, "", Limits{QPS: 10, Burst: 10}, logins)
	if err != nil {
		t.Fatal(err)
	}
	return k
}

func TestExpiredLoginIsLoginRequired(t *testing.T) {
	c, err := expiredClusters(t, nil).Client(t.Context(), "hub")
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.WhoAmI(t.Context())
	e := domain.AsError(err)
	if e.Status != 401 || e.Reason != "LoginRequired" || e.Cluster != "hub" {
		t.Fatalf("want 401 LoginRequired for hub, got %d %s %q: %s", e.Status, e.Reason, e.Cluster, e.Message)
	}
}

func TestLogin(t *testing.T) {
	tests := []struct {
		name    string
		cluster string
		logins  LoginCommands
		status  int
		want    string
	}{
		{"runs the plugin's login", "hub", LoginCommands{"false": {"true"}}, 0, ""},
		{"reports a failed login", "hub", LoginCommands{"false": {"sh", "-c", "echo first >&2; echo cancelled >&2; exit 1"}}, 401, "exit status 1: cancelled"},
		{"no login for the plugin", "hub", LoginCommands{"gke-gcloud-auth-plugin": {"true"}}, 422, "no login command for credential plugin false"},
		{"no plugin to renew", "static", LoginCommands{"false": {"true"}}, 422, `user "token" has no credential plugin`},
		{"no such context", "nowhere", LoginCommands{"false": {"true"}}, 404, `no kubeconfig context named "nowhere"`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := expiredClusters(t, tt.logins).Login(context.Background(), tt.cluster)
			if tt.status == 0 {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			e := domain.AsError(err)
			if e.Status != tt.status || !strings.Contains(e.Message, tt.want) {
				t.Fatalf("want %d containing %q, got %d: %s", tt.status, tt.want, e.Status, e.Message)
			}
		})
	}
}
