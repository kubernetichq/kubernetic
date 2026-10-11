package config

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const valid = `
server:
  address: 127.0.0.1:8080
auth:
  mode: kubeconfig
store:
  name: local
  path: ~/.kubernetic/store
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
	if c.Store.Name != "local" || !filepath.IsAbs(c.Store.Path) || !strings.HasSuffix(c.Store.Path, filepath.Join(".kubernetic", "store")) {
		t.Fatalf("want the store under the home directory, got %+v", c.Store)
	}
	if c.Metrics.Address != "" {
		t.Fatalf("metrics are off unless configured, got %q", c.Metrics.Address)
	}
	c, err = Parse([]byte(valid + "metrics:\n  address: 127.0.0.1:9090\n"))
	if err != nil || c.Metrics.Address != "127.0.0.1:9090" {
		t.Fatalf("got %q, %v", c.Metrics.Address, err)
	}
}

func TestParseRejects(t *testing.T) {
	tests := []struct {
		name, from, to, want string
	}{
		{"public address in kubeconfig mode", "127.0.0.1:8080", "0.0.0.0:8080", "must listen on a loopback address"},
		{"address without port", "127.0.0.1:8080", "127.0.0.1", "server.address"},
		{"no store in kubeconfig mode", "  path: ~/.kubernetic/store\n", "", "store.path: auth.mode \"kubeconfig\""},
		{"unnamed store in kubeconfig mode", "  name: local\n", "", "store.name: auth.mode \"kubeconfig\""},
		{"unknown auth mode", "mode: kubeconfig", "mode: saml", `auth.mode: "saml" is not supported`},
		{"hub name not a DNS label", "name: hub", "name: Hub_1", "hub.name"},
		{"no fan-out timeout", "timeout: 10s", "timeout: 0s", "fanOut.timeout"},
		{"no kube API rate", "qps: 50", "qps: 0", "kubeAPI.qps"},
		{"no kube API burst", "burst: 100", "burst: 0", "kubeAPI.burst"},
		{"no cluster status interval", "interval: 30s", "interval: 0s", "controllers.clusterStatus.interval"},
		{"unknown field", "fanOut:", "fanout:", "field fanout not found"},
		{"metrics address without port", "hub:\n", "metrics:\n  address: 127.0.0.1\nhub:\n", "metrics.address"},
		{"metrics on the server's port", "hub:\n", "metrics:\n  address: 127.0.0.1:8080\nhub:\n", "must not be server.address's port"},
		{"public metrics in kubeconfig mode", "hub:\n", "metrics:\n  address: 0.0.0.0:9090\nhub:\n", "metrics.address: auth.mode \"kubeconfig\""},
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

const validOIDC = `
server:
  address: 0.0.0.0:8080
auth:
  mode: oidc
  oidc:
    provider: google
    clientID: client.apps.googleusercontent.com
    publicURL: https://idp.example.com
    allowedDomains: [example.com]
    sessionMaxAge: 12h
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

func TestParseOIDC(t *testing.T) {
	t.Setenv(EnvOIDCClientSecret, "s3cret")
	c, err := Parse([]byte(validOIDC))
	if err != nil {
		t.Fatal(err)
	}
	if c.Auth.OIDC.ClientSecret != "s3cret" || c.Auth.OIDC.CallbackURL() != "https://idp.example.com/api/auth/callback" {
		t.Fatalf("got %+v", c.Auth.OIDC)
	}
}

func TestParseOIDCRejects(t *testing.T) {
	tests := []struct {
		name, from, to, secret, want string
	}{
		{"no client secret", "", "", "", "$OIDC_CLIENT_SECRET"},
		{"unknown provider", "provider: google", "provider: okta", "s", `auth.oidc.provider: "okta" is not supported`},
		{"no client ID", "clientID: client.apps.googleusercontent.com", `clientID: ""`, "s", "auth.oidc.clientID"},
		{"plain http", "https://idp.example.com", "http://idp.example.com", "s", "auth.oidc.publicURL"},
		{"URL with a path", "https://idp.example.com", "https://example.com/idp", "s", "auth.oidc.publicURL"},
		{"email as domain", "[example.com]", "[me@example.com]", "s", "auth.oidc.allowedDomains"},
		{"no session age", "sessionMaxAge: 12h", "sessionMaxAge: 0s", "s", "auth.oidc.sessionMaxAge"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv(EnvOIDCClientSecret, tt.secret)
			_, err := Parse([]byte(strings.Replace(validOIDC, tt.from, tt.to, 1)))
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("want error containing %q, got %v", tt.want, err)
			}
		})
	}
}

func TestParseOIDCAllowsLocalHTTP(t *testing.T) {
	t.Setenv(EnvOIDCClientSecret, "s")
	if _, err := Parse([]byte(strings.Replace(validOIDC, "https://idp.example.com", "http://localhost:8080", 1))); err != nil {
		t.Fatal(err)
	}
}
