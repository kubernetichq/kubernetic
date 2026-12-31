package config

import (
	"os"
	"path/filepath"
	"reflect"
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

// With no file, the built-in defaults are the config; a file sets only what differs.
func TestParseDefaults(t *testing.T) {
	c, err := Parse(nil)
	if err != nil {
		t.Fatalf("the built-in defaults must be valid: %v", err)
	}
	if c.Auth.Mode != AuthKubeconfig || c.Server.Address != "127.0.0.1:8080" || c.Store.Name != "local" {
		t.Fatalf("got %+v", c)
	}
	o, err := Parse([]byte("server:\n  address: 127.0.0.1:9000\nkubeconfig:\n  logins:\n    aws: [aws, sso, login]\n"))
	if err != nil {
		t.Fatal(err)
	}
	if o.Server.Address != "127.0.0.1:9000" || len(o.Kubeconfig.Logins) != len(c.Kubeconfig.Logins)+1 {
		t.Fatalf("got %+v", o)
	}
	o.Server.Address, o.Kubeconfig.Logins = c.Server.Address, c.Kubeconfig.Logins
	if !reflect.DeepEqual(o, c) {
		t.Fatalf("what the file leaves out keeps its default: got %+v, want %+v", o, c)
	}
}

// Run locally, actions may create Jobs, CNPG Backups and what Velero is asked by: a CronJob's Run now, a
// ScheduledBackup's Back up now, a Velero Schedule's, and a Velero Backup's Restore, Delete with its data and
// Download log; a Tekton run again, and an Argo Workflow again or a CronWorkflow's Run now.
func TestParseDefaultCreatableKinds(t *testing.T) {
	c, err := Parse(nil)
	if err != nil {
		t.Fatal(err)
	}
	want := []Kind{
		{Group: "batch", Kind: "Job"},
		{Group: "postgresql.cnpg.io", Kind: "Backup"},
		{Group: "velero.io", Kind: "Backup"},
		{Group: "velero.io", Kind: "Restore"},
		{Group: "velero.io", Kind: "DeleteBackupRequest"},
		{Group: "velero.io", Kind: "DownloadRequest"},
		{Group: "tekton.dev", Kind: "PipelineRun"},
		{Group: "tekton.dev", Kind: "TaskRun"},
		{Group: "argoproj.io", Kind: "Workflow"},
		{Group: "longhorn.io", Kind: "Snapshot"},
		{Group: "longhorn.io", Kind: "Backup"},
	}
	if !reflect.DeepEqual(c.Actions.Create, want) {
		t.Fatalf("got %+v, want %+v", c.Actions.Create, want)
	}
	if !(Kind{Group: "rbac.authorization.k8s.io", Kind: "Role"}).Forbidden() || !(Kind{Kind: "Secret"}).Forbidden() || !(Kind{Kind: "ServiceAccount"}).Forbidden() {
		t.Fatal("RBAC objects, Secrets and ServiceAccounts are always forbidden")
	}
}

// Run locally, the portal checks for a newer version unless told not to.
func TestParseUpdates(t *testing.T) {
	c, err := Parse(nil)
	if err != nil || !c.Updates.Check {
		t.Fatalf("want updates.check on by default, got %+v, %v", c.Updates, err)
	}
	c, err = Parse([]byte("updates:\n  check: false\n"))
	if err != nil || c.Updates.Check {
		t.Fatalf("want updates.check off, got %+v, %v", c.Updates, err)
	}
	t.Setenv(EnvOIDCClientSecret, "s")
	c, err = Parse([]byte(validOIDC + "updates:\n  check: true\n"))
	if err != nil || !c.Updates.Check {
		t.Fatalf("a shared deployment checks when it says so, got %+v, %v", c.Updates, err)
	}
}

func TestLoadWithoutFile(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv(EnvFile, "")
	c, err := Load()
	if err != nil || c.Auth.Mode != AuthKubeconfig || Source() != BuiltIn {
		t.Fatalf("want the built-in defaults, got %+v from %s, %v", c, Source(), err)
	}
	if err := os.WriteFile(DefaultFile, []byte("fanOut:\n  timeout: 20s\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	c, err = Load()
	if err != nil || c.FanOut.Timeout != 20*time.Second || Source() != DefaultFile {
		t.Fatalf("want application.yaml on top, got %+v from %s, %v", c.FanOut, Source(), err)
	}
	// A file asked for by name must exist.
	t.Setenv(EnvFile, "missing.yaml")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "missing.yaml") {
		t.Fatalf("want an error naming the file, got %v", err)
	}
}

func TestParseRejects(t *testing.T) {
	tests := []struct {
		name, from, to, want string
	}{
		{"public address in kubeconfig mode", "127.0.0.1:8080", "0.0.0.0:8080", "must listen on a loopback address"},
		{"address without port", "127.0.0.1:8080", "127.0.0.1", "server.address"},
		{"no store in kubeconfig mode", "path: ~/.kubernetic/store", `path: ""`, "store.path: auth.mode \"kubeconfig\""},
		{"unnamed store in kubeconfig mode", "name: local", `name: ""`, "store.name: auth.mode \"kubeconfig\""},
		{"empty hub", "path: ~/.kubernetic/store", "path: ~/.kubernetic/store\n  hubs: [\"\"]", "store.hubs: each must be a kubeconfig context"},
		{"hub named like the store", "path: ~/.kubernetic/store", "path: ~/.kubernetic/store\n  hubs: [local]", `store.hubs: "local" is the store's own name`},
		{"hub listed twice", "path: ~/.kubernetic/store", "path: ~/.kubernetic/store\n  hubs: [prod, prod]", `store.hubs: "prod" is listed twice`},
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
		{"action creating a Secret", "hub:\n", "actions:\n  create:\n    - { group: \"\", kind: Secret }\nhub:\n", "actions.create: Secret may never be created"},
		{"action creating a ServiceAccount", "hub:\n", "actions:\n  create:\n    - { kind: ServiceAccount }\nhub:\n", "actions.create: ServiceAccount may never"},
		{"action creating RBAC", "hub:\n", "actions:\n  create:\n    - { group: rbac.authorization.k8s.io, kind: ClusterRoleBinding }\nhub:\n", "actions.create: ClusterRoleBinding.rbac.authorization.k8s.io may never"},
		{"action creating no kind", "hub:\n", "actions:\n  create:\n    - { group: batch, kind: job }\nhub:\n", `actions.create: "job" must be a kind`},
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

// A shared deployment gets none of local mode's defaults: what it leaves out is missing.
func TestParseOIDCTakesNoDefaults(t *testing.T) {
	t.Setenv(EnvOIDCClientSecret, "s")
	c, err := Parse([]byte(validOIDC))
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(c.Store, Store{}) || len(c.Kubeconfig.Logins) != 0 || len(c.Actions.Create) != 0 || c.Updates.Check {
		t.Fatalf("want nothing of local mode's, got %+v, %+v", c.Store, c.Kubeconfig)
	}
	for _, tt := range []struct{ drop, want string }{
		{"server:\n  address: 0.0.0.0:8080\n", "server.address"},
		{"kubeAPI:\n  qps: 50\n  burst: 100\n", "kubeAPI.qps"},
		{"fanOut:\n  timeout: 10s\n", "fanOut.timeout"},
		{"controllers:\n  clusterStatus:\n    interval: 30s\n", "controllers.clusterStatus.interval"},
	} {
		_, err := Parse([]byte(strings.Replace(validOIDC, tt.drop, "", 1)))
		if err == nil || !strings.Contains(err.Error(), tt.want) {
			t.Fatalf("without %q: want error containing %q, got %v", tt.drop, tt.want, err)
		}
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
		{"hubs with no local store", "hub:\n", "store:\n  hubs: [prod]\nhub:\n", "s", `store.hubs: auth.mode "oidc" has no local store`},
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

// Sessions are in memory unless a store is named, which then needs its key.
func TestParseOIDCSessionStore(t *testing.T) {
	t.Setenv(EnvOIDCClientSecret, "s")
	key := strings.Repeat("k", MinSessionKey)
	withStore := strings.Replace(validOIDC, "sessionMaxAge: 12h", "sessionMaxAge: 12h\n    sessionStore:\n      secret: portal-sessions", 1)

	t.Setenv(EnvOIDCSessionKey, key)
	c, err := Parse([]byte(validOIDC))
	if err != nil || c.Auth.OIDC.SessionStore != (SessionStore{}) {
		t.Fatalf("no store asked for: %+v, %v", c.Auth.OIDC.SessionStore, err)
	}
	c, err = Parse([]byte(withStore))
	if err != nil || c.Auth.OIDC.SessionStore.Secret != "portal-sessions" || c.Auth.OIDC.SessionKey != key {
		t.Fatalf("got %+v, %v", c.Auth.OIDC.SessionStore, err)
	}

	for name, tt := range map[string]struct{ config, key, want string }{
		"no key":          {withStore, "", "$OIDC_SESSION_KEY"},
		"short key":       {withStore, "hunter2", "at least 32 characters"},
		"not a name":      {strings.Replace(withStore, "portal-sessions", "Portal/Sessions", 1), key, "auth.oidc.sessionStore.secret"},
		"key in the file": {strings.Replace(withStore, "secret: portal-sessions", "secret: portal-sessions\n      key: "+key, 1), key, "field key not found"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv(EnvOIDCSessionKey, tt.key)
			_, err := Parse([]byte(tt.config))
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
