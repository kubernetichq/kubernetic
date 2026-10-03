package config

import (
	"os"
	"strings"
	"testing"
)

const validGitHubAPI = `
server:
  address: 0.0.0.0:8443
  certFile: /tls/tls.crt
  keyFile: /tls/tls.key
organizations:
  - owner: acme
    namespace: github
cache:
  ttl: 1m
  idleAfter: 5m
  maxAge: 24h
`

func TestParseGitHubAPI(t *testing.T) {
	t.Setenv(EnvGitHubToken, "t0ken")
	c, err := ParseGitHubAPI([]byte(validGitHubAPI))
	if err != nil {
		t.Fatal(err)
	}
	if token, _ := c.Token(); token != "t0ken" || c.Organizations[0].Namespace != "github" {
		t.Fatalf("config = %+v", c)
	}
	// Metrics are served only where asked for.
	c, err = ParseGitHubAPI([]byte(validGitHubAPI + "metrics:\n  address: 0.0.0.0:9090\n"))
	if err != nil || c.Metrics.Address != "0.0.0.0:9090" {
		t.Fatalf("with metrics: %+v, %v", c.Metrics, err)
	}
}

func TestGitHubAPIExampleIsValid(t *testing.T) {
	t.Setenv(EnvGitHubToken, "t0ken")
	raw, err := os.ReadFile("../../application.github.yaml")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ParseGitHubAPI(raw); err != nil {
		t.Fatal(err)
	}
}

func TestParseGitHubAPIRejects(t *testing.T) {
	for _, tc := range []struct {
		name, from, to, token, want string
	}{
		{"no token", "", "", "", "$GITHUB_TOKEN"},
		{"a namespace that isn't one", "namespace: github", "namespace: GitHub_", "t", "organizations[0].namespace"},
		{"an owner that isn't a login", "owner: acme", "owner: acme/web", "t", "organizations[0].owner"},
		{"no organization", "  - owner: acme\n    namespace: github\n", "  []\n", "t", "organizations: at least one"},
		{"a TTL that would exhaust the rate limit", "ttl: 1m", "ttl: 1s", "t", "cache.ttl"},
		{"reads that would never pause", "idleAfter: 5m", "idleAfter: 30s", "t", "cache.idleAfter"},
		{"an answer too old before the reads pause", "maxAge: 24h", "maxAge: 2m", "t", "cache.maxAge"},
		{"no serving certificate", "  certFile: /tls/tls.crt\n", "", "t", "server.certFile"},
		{"an unknown field", "cache:", "token: abc\ncache:", "t", "field token not found"},
		{"metrics that aren't host:port", "cache:", "metrics: { address: \"9090\" }\ncache:", "t", "metrics.address"},
		{"metrics on the API's port", "cache:", "metrics: { address: \"127.0.0.1:8443\" }\ncache:", "t", "metrics.address"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(EnvGitHubToken, tc.token)
			_, err := ParseGitHubAPI([]byte(strings.Replace(validGitHubAPI, tc.from, tc.to, 1)))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want one naming %q", err, tc.want)
			}
		})
	}
}
