package config

import (
	"strings"
	"testing"
	"time"
)

const valid = `
server:
  address: 127.0.0.1:8080
auth:
  mode: kubeconfig
hub:
  name: hub
kubeAPI:
  qps: 50
  burst: 100
fanOut:
  timeout: 10s
controllers:
  clusterStatus:
    interval: 30s
`

func TestParse(t *testing.T) {
	c, err := Parse([]byte(valid))
	if err != nil {
		t.Fatal(err)
	}
	if c.FanOut.Timeout != 10*time.Second || c.Hub.Name != "hub" || c.KubeAPI.QPS != 50 || c.KubeAPI.Burst != 100 {
		t.Fatalf("got %+v", c)
	}
}

func TestParseRejects(t *testing.T) {
	tests := []struct {
		name, from, to, want string
	}{
		{"public address in kubeconfig mode", "127.0.0.1:8080", "0.0.0.0:8080", "must listen on a loopback address"},
		{"address without port", "127.0.0.1:8080", "127.0.0.1", "server.address"},
		{"unknown auth mode", "mode: kubeconfig", "mode: oidc", `auth.mode: "oidc" is not supported`},
		{"hub name not a DNS label", "name: hub", "name: Hub_1", "hub.name"},
		{"no fan-out timeout", "timeout: 10s", "timeout: 0s", "fanOut.timeout"},
		{"no kube API rate", "qps: 50", "qps: 0", "kubeAPI.qps"},
		{"no kube API burst", "burst: 100", "burst: 0", "kubeAPI.burst"},
		{"no cluster status interval", "interval: 30s", "interval: 0s", "controllers.clusterStatus.interval"},
		{"unknown field", "fanOut:", "fanout:", "field fanout not found"},
		{"empty login command", "hub:\n", "kubeconfig:\n  logins:\n    gke-gcloud-auth-plugin: []\nhub:\n", "kubeconfig.logins.gke-gcloud-auth-plugin: must be a command"},
		{"login keyed by path", "hub:\n", "kubeconfig:\n  logins:\n    /bin/plugin: [login]\nhub:\n", `kubeconfig.logins: "/bin/plugin" must be`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := Parse([]byte(strings.Replace(valid, tt.from, tt.to, 1)))
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("want error containing %q, got %v", tt.want, err)
			}
		})
	}
}

func TestLocalhostIsLoopback(t *testing.T) {
	if _, err := Parse([]byte(strings.Replace(valid, "127.0.0.1:8080", "localhost:8080", 1))); err != nil {
		t.Fatal(err)
	}
}
