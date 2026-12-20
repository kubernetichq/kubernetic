// Package config loads and validates the configuration: the defaults built
// into the binary, and the application.yaml that changes them.
package config

import (
	"bytes"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// EnvFile names the environment variable that overrides DefaultFile.
const (
	EnvFile     = "CONFIG_FILE"
	DefaultFile = "application.yaml"
)

// defaults is the config of a portal run locally, complete and valid by
// itself. A local config file is read on top of it, so it sets only what
// differs; see Parse for the ones that get none of it.
//
//go:embed application-default.yaml
var defaults []byte

// BuiltIn is what Source says when no file is read.
const BuiltIn = "built-in defaults"

// Auth modes: kubeconfig acts with your own kubeconfig, for running on your
// machine; oidc signs users in with an IdP and relays each one's token to the
// clusters (docs/design/access-model.md), for a shared deployment.
const (
	AuthKubeconfig = "kubeconfig"
	AuthOIDC       = "oidc"
)

// IdPs oidc mode can sign in with. Others are designed in
// docs/design/identity-providers.md.
const ProviderGoogle = "google"

// The OAuth client secret comes from one of these, never application.yaml:
// EnvOIDCClientSecret holds it, or EnvOIDCClientSecretFile names a file
// holding it, such as a mounted Secret. Only the file is picked up again
// when it changes: a process's environment never does.
const (
	EnvOIDCClientSecret     = "OIDC_CLIENT_SECRET"
	EnvOIDCClientSecretFile = "OIDC_CLIENT_SECRET_FILE"
)

// The key that seals sessions kept through a restart
// (auth.oidc.sessionStore) comes the same two ways, and never from
// application.yaml either. A new key ends every session kept.
const (
	EnvOIDCSessionKey     = "OIDC_SESSION_KEY"
	EnvOIDCSessionKeyFile = "OIDC_SESSION_KEY_FILE"
)

// MinSessionKey is how short the session key may be: 256 bits, such as
// `openssl rand -base64 32` prints.
const MinSessionKey = 32

type Config struct {
	Server      Server      `yaml:"server"`
	Auth        Auth        `yaml:"auth"`
	Hub         Hub         `yaml:"hub"`
	Kubeconfig  Kubeconfig  `yaml:"kubeconfig"`
	Store       Store       `yaml:"store"`
	KubeAPI     KubeAPI     `yaml:"kubeAPI"`
	FanOut      FanOut      `yaml:"fanOut"`
	Controllers Controllers `yaml:"controllers"`
	Metrics     Metrics     `yaml:"metrics"`
	Actions     Actions     `yaml:"actions"`
	Updates     Updates     `yaml:"updates"`
}

// Updates is whether the portal checks for a newer version of itself: at
// start and once a day, asking www.kubernetic.com's latest.json and saying
// only its version, edition and platform. The UI shows what it finds. On by
// default run locally; a shared deployment checks only when it says so.
type Updates struct {
	Check bool `yaml:"check"`
}

// Actions bounds what a View's actions may do. An action runs as
// whoever clicks it, and whoever edits views writes it: this is set where
// they can't change it, and the UI holds every action to it.
type Actions struct {
	// Create lists the kinds an action may create (its `create`), always in
	// the namespace of the object it runs on. Empty: none. Never RBAC
	// objects, Secrets or ServiceAccounts (forbiddenCreate).
	Create []Kind `yaml:"create"`
}

// Kind is a kind of object by its API group, "" for the core group.
type Kind struct {
	Group string `yaml:"group"`
	Kind  string `yaml:"kind"`
}

// forbiddenCreate is what no action may create, whatever actions.create
// says: an action that did would grant access, or read it, as whoever
// clicked it. Every kind of an empty-Kind entry's group.
var forbiddenCreate = []Kind{
	{Group: "rbac.authorization.k8s.io"},
	{Group: "", Kind: "Secret"},
	{Group: "", Kind: "ServiceAccount"},
}

// Forbidden says whether no action may create k.
func (k Kind) Forbidden() bool {
	for _, f := range forbiddenCreate {
		if k.Group == f.Group && (f.Kind == "" || strings.EqualFold(k.Kind, f.Kind)) {
			return true
		}
	}
	return false
}

var kindName = regexp.MustCompile(`^[A-Z][A-Za-z0-9]*$`)

// String is the kind as kubectl names a type: Job.batch, or Secret for the core group.
func (k Kind) String() string {
	if k.Group == "" {
		return k.Kind
	}
	return k.Kind + "." + k.Group
}

// Metrics is where Prometheus scrapes the IDP's own metrics (the phase of
// every registered cluster): a listener of its own, apart from
// server.address, so it needs no session and the route to users never
// exposes it.
type Metrics struct {
	// Address to serve /metrics on, host:port; empty serves none.
	Address string `yaml:"address"`
}

type Server struct {
	// Address to listen on, host:port.
	Address string `yaml:"address"`
}

type Auth struct {
	Mode string `yaml:"mode"`
	// OIDC configures oidc mode; unused in kubeconfig mode.
	OIDC OIDC `yaml:"oidc"`
}

// OIDC is how oidc mode signs users in. The hub keeps each user's tokens in a
// server-side session and forwards the access token to the clusters, whose
// API servers must trust the IdP.
type OIDC struct {
	// Provider is the IdP: google.
	Provider string `yaml:"provider"`
	// ClientID of the OAuth client registered with the IdP.
	ClientID string `yaml:"clientID"`
	// ClientSecret comes from $OIDC_CLIENT_SECRET, never from the file.
	ClientSecret string `yaml:"-"`
	// PublicURL is where browsers reach the IDP. The IdP redirects back to
	// PublicURL + /api/auth/callback, which the OAuth client must allow.
	PublicURL string `yaml:"publicURL"`
	// AllowedDomains are the Google Workspace domains (the ID token's hd claim)
	// whose users may sign in. Empty: any verified Google account, which
	// Kubernetes RBAC still has to grant something.
	AllowedDomains []string `yaml:"allowedDomains"`
	// SessionMaxAge is how long a sign-in lasts before the user signs in again.
	SessionMaxAge time.Duration `yaml:"sessionMaxAge"`
	// SessionStore keeps sessions through a restart. Unset, they are in
	// memory only, and a restart signs everyone out.
	SessionStore SessionStore `yaml:"sessionStore"`
	// SessionKey seals what SessionStore keeps. It comes from
	// $OIDC_SESSION_KEY, never from the file.
	SessionKey string `yaml:"-"`
}

// SessionStore is where sessions outlive the process: sealed so that only a
// request with the session's own cookie opens one, whoever reads the store
// (docs/design/identity-providers.md).
type SessionStore struct {
	// Secret names a Secret in the portal's namespace, which must exist and
	// which the portal's ServiceAccount may get and update. Empty: none.
	Secret string `yaml:"secret"`
}

type Hub struct {
	// Name the hub cluster goes by in the IDP: in cluster queries, AccessPolicy
	// rules, and the hub's own `Cluster`.
	Name string `yaml:"name"`
}

// Store is where kubeconfig mode keeps the IDP's own objects: a folder on this
// machine, in the hub's place, so no cluster needs anything installed. Unused
// in oidc mode, where the hub cluster holds them.
type Store struct {
	// Name the store goes by where a cluster is named (the UI's queries for
	// the IDP's own objects). No kubeconfig context may have it.
	Name string `yaml:"name"`
	// Path of the folder; a leading ~/ is your home directory.
	Path string `yaml:"path"`
	// Hubs are kubeconfig contexts whose cluster is the hub of a shared
	// deployment: their Pages, Views, Forms, Profiles and
	// Themes show under the store's files, as you read them there. Saving one
	// writes a file in its place; the hub is never written. Empty: none.
	Hubs []string `yaml:"hubs"`
}

// Kubeconfig is where kubeconfig mode finds clusters: every context is the
// cluster of its name, and none is the hub. Context is for `install` only,
// which sets up the hub of a shared deployment.
type Kubeconfig struct {
	// Path to the kubeconfig. Empty: $KUBECONFIG, else ~/.kube/config.
	Path string `yaml:"path"`
	// Context of the hub `install` installs on. Empty: the kubeconfig's current context.
	Context string `yaml:"context"`
	// Logins renew an expired login from the UI's "Sign in" button: the
	// command to run, by the credential plugin a kubeconfig user runs (its
	// executable's base name). The command must sign in without a terminal,
	// as `gcloud auth login` does through the browser.
	Logins map[string][]string `yaml:"logins"`
	// WSL, on Windows, reads a WSL distro's kubeconfig too, and runs its
	// credential plugins and logins there.
	WSL WSL `yaml:"wsl"`
}

// WSL is the distro of Windows' Subsystem for Linux whose kubeconfig the
// portal reads on Windows, after Windows' own: its contexts, with the
// credential plugins and logins of their users run in the distro. Elsewhere
// it is unused.
type WSL struct {
	// Enabled reads the distro's kubeconfig, where WSL is installed.
	Enabled bool `yaml:"enabled"`
	// Distro is its name, as `wsl -l` lists it. Empty: the default one.
	Distro string `yaml:"distro"`
}

// KubeAPI bounds the requests the IDP sends each cluster's API server, for
// every page, watch and controller together: one token bucket per cluster.
// The API server's priority and fairness protects it; this only keeps the IDP
// from flooding it. client-go's own default (5/s, bursts of 10) makes a page
// with a dozen lists wait.
type KubeAPI struct {
	// QPS is the sustained rate, in requests per second.
	QPS float32 `yaml:"qps"`
	// Burst is how many requests may go at once above that rate.
	Burst int `yaml:"burst"`
}

type FanOut struct {
	// Timeout bounds each cluster's share of a fan-out list.
	Timeout time.Duration `yaml:"timeout"`
}

// Controllers are the IDP's own control loops, run by `serve`.
type Controllers struct {
	ClusterStatus ClusterStatus `yaml:"clusterStatus"`
}

// ClusterStatus keeps each `Cluster`'s status (phase, version, heartbeat) current.
type ClusterStatus struct {
	// Interval between probes of every cluster.
	Interval time.Duration `yaml:"interval"`
}

// Load reads the file named by $CONFIG_FILE, or application.yaml, as Parse
// does. application.yaml need not exist: the built-in defaults then stand
// alone. A file $CONFIG_FILE names must.
func Load() (Config, error) {
	path, required := file()
	raw, err := os.ReadFile(path)
	switch {
	case err == nil:
	case !required && errors.Is(err, fs.ErrNotExist):
		path = BuiltIn
	default:
		return Config{}, fmt.Errorf("read config (set %s to point elsewhere): %w", EnvFile, err)
	}
	c, err := Parse(raw)
	if err != nil {
		return Config{}, fmt.Errorf("config %s: %w", path, err)
	}
	return c, nil
}

// Source is where Load reads the config from: a file's path, or BuiltIn.
func Source() string {
	path, required := file()
	if _, err := os.Stat(path); !required && errors.Is(err, fs.ErrNotExist) {
		return BuiltIn
	}
	return path
}

// file is the config file's path, and whether it was asked for by name.
func file() (path string, required bool) {
	if path := os.Getenv(EnvFile); path != "" {
		return path, true
	}
	return DefaultFile, false
}

// Parse decodes and validates a config, taking secrets from the environment.
// Unknown fields are errors.
//
// The built-in defaults are local mode's alone. A config that leaves
// auth.mode out, or sets kubeconfig, is read on top of them: what it leaves
// out keeps its default (a list is replaced whole, kubeconfig.logins by
// plugin), so an empty one is the defaults. One of any other mode gets none:
// a shared deployment says everything itself, and never runs on what suits a
// laptop.
func Parse(raw []byte) (Config, error) {
	var c Config
	if err := decode(raw, &c); err != nil {
		return Config{}, err
	}
	if c.Auth.Mode == "" || c.Auth.Mode == AuthKubeconfig {
		c = Config{}
		for _, doc := range [][]byte{defaults, raw} {
			if err := decode(doc, &c); err != nil {
				return Config{}, err
			}
		}
	}
	var err error
	if c.Auth.OIDC.ClientSecret, err = secretFrom(EnvOIDCClientSecret, EnvOIDCClientSecretFile); err != nil {
		return Config{}, err
	}
	if c.Auth.OIDC.SessionKey, err = secretFrom(EnvOIDCSessionKey, EnvOIDCSessionKeyFile); err != nil {
		return Config{}, err
	}
	if rest, ok := strings.CutPrefix(c.Store.Path, "~/"); ok {
		home, err := os.UserHomeDir()
		if err != nil {
			return Config{}, fmt.Errorf("store.path: %w", err)
		}
		c.Store.Path = filepath.Join(home, rest)
	}
	return c, c.Validate()
}

// decode reads doc into c, leaving what it doesn't set as it was.
func decode(doc []byte, c *Config) error {
	dec := yaml.NewDecoder(bytes.NewReader(doc))
	dec.KnownFields(true)
	// An empty document (EOF) sets nothing.
	if err := dec.Decode(c); err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	return nil
}

// secretFrom is the secret $env holds, or the file $envFile names does.
func secretFrom(env, envFile string) (string, error) {
	secret, file := os.Getenv(env), os.Getenv(envFile)
	if file == "" {
		return secret, nil
	}
	if secret != "" {
		return "", fmt.Errorf("set $%s or $%s, not both", env, envFile)
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		return "", fmt.Errorf("$%s: %w", envFile, err)
	}
	return strings.TrimSpace(string(raw)), nil
}

var (
	dns1123          = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?$`)
	dns1123Subdomain = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$`)
)

func (c Config) Validate() error {
	var errs []error
	host, port, err := net.SplitHostPort(c.Server.Address)
	if err != nil || port == "" {
		errs = append(errs, fmt.Errorf("server.address: %q is not host:port", c.Server.Address))
	}
	switch c.Auth.Mode {
	case AuthKubeconfig:
		// The kubeconfig's credentials act for whoever reaches the server, so it
		// must only be reachable from this machine.
		if err == nil && !isLoopback(host) {
			errs = append(errs, fmt.Errorf("server.address: auth.mode %q acts with your own kubeconfig credentials and must listen on a loopback address (127.0.0.1, ::1 or localhost), got %q", AuthKubeconfig, host))
		}
		if !dns1123.MatchString(c.Store.Name) || len(c.Store.Name) > 63 {
			errs = append(errs, fmt.Errorf("store.name: auth.mode %q keeps the portal's objects in a local store, whose name must be a DNS-1123 label such as local, got %q", AuthKubeconfig, c.Store.Name))
		}
		if c.Store.Path == "" {
			errs = append(errs, fmt.Errorf("store.path: auth.mode %q keeps the portal's objects in a folder on this machine: required, such as ~/.kubernetic/store", AuthKubeconfig))
		}
		seen := map[string]bool{}
		for _, h := range c.Store.Hubs {
			switch {
			case h == "":
				errs = append(errs, errors.New("store.hubs: each must be a kubeconfig context, got an empty one"))
			case h == c.Store.Name:
				errs = append(errs, fmt.Errorf("store.hubs: %q is the store's own name (store.name), not a kubeconfig context", h))
			case seen[h]:
				errs = append(errs, fmt.Errorf("store.hubs: %q is listed twice", h))
			}
			seen[h] = true
		}
	case AuthOIDC:
		errs = append(errs, c.Auth.OIDC.validate()...)
		if len(c.Store.Hubs) > 0 {
			errs = append(errs, fmt.Errorf("store.hubs: auth.mode %q has no local store: it runs in the hub, which holds the portal's objects", AuthOIDC))
		}
	case "":
		errs = append(errs, errors.New("auth.mode: required, one of [kubeconfig oidc]"))
	default:
		errs = append(errs, fmt.Errorf("auth.mode: %q is not supported, one of [kubeconfig oidc]", c.Auth.Mode))
	}
	if strings.ContainsAny(c.Kubeconfig.WSL.Distro, `\/ "`) {
		errs = append(errs, fmt.Errorf("kubeconfig.wsl.distro: must be a distro's name as `wsl -l` lists it, such as Ubuntu, got %q", c.Kubeconfig.WSL.Distro))
	}
	for plugin, command := range c.Kubeconfig.Logins {
		if plugin == "" || strings.ContainsRune(plugin, '/') {
			errs = append(errs, fmt.Errorf("kubeconfig.logins: %q must be a credential plugin's executable name, such as gke-gcloud-auth-plugin", plugin))
		}
		if len(command) == 0 || command[0] == "" {
			errs = append(errs, fmt.Errorf("kubeconfig.logins.%s: must be a command, such as [gcloud, auth, login]", plugin))
		}
	}
	if !dns1123.MatchString(c.Hub.Name) || len(c.Hub.Name) > 63 {
		errs = append(errs, fmt.Errorf("hub.name: %q must be a DNS-1123 label (lowercase alphanumerics and '-')", c.Hub.Name))
	}
	if c.KubeAPI.QPS <= 0 {
		errs = append(errs, fmt.Errorf("kubeAPI.qps: must be a positive number of requests per second such as 50, got %v", c.KubeAPI.QPS))
	}
	if c.KubeAPI.Burst < 1 {
		errs = append(errs, fmt.Errorf("kubeAPI.burst: must be at least 1, such as 100, got %d", c.KubeAPI.Burst))
	}
	if c.FanOut.Timeout <= 0 {
		errs = append(errs, fmt.Errorf("fanOut.timeout: must be a positive duration such as 10s, got %q", c.FanOut.Timeout))
	}
	if c.Controllers.ClusterStatus.Interval <= 0 {
		errs = append(errs, fmt.Errorf("controllers.clusterStatus.interval: must be a positive duration such as 30s, got %q", c.Controllers.ClusterStatus.Interval))
	}
	for _, k := range c.Actions.Create {
		switch {
		case !kindName.MatchString(k.Kind):
			errs = append(errs, fmt.Errorf("actions.create: %q must be a kind, such as Job", k.Kind))
		case k.Group != "" && !dns1123Subdomain.MatchString(k.Group):
			errs = append(errs, fmt.Errorf("actions.create: %q must be an API group, such as batch, or empty for the core group", k.Group))
		case k.Forbidden():
			errs = append(errs, fmt.Errorf("actions.create: %s may never be created by an action: RBAC objects, Secrets and ServiceAccounts would act for, or with, whoever clicks it", k))
		}
	}
	if a := c.Metrics.Address; a != "" {
		mhost, mport, merr := net.SplitHostPort(a)
		switch {
		case merr != nil || mport == "":
			errs = append(errs, fmt.Errorf("metrics.address: %q is not host:port", a))
		case mport == port && (mhost == host || isWildcard(mhost) || isWildcard(host)):
			errs = append(errs, fmt.Errorf("metrics.address: %q must not be server.address's port: metrics are served apart from the UI and API", a))
		case c.Auth.Mode == AuthKubeconfig && !isLoopback(mhost):
			// The clusters it names are the ones your kubeconfig reaches.
			errs = append(errs, fmt.Errorf("metrics.address: auth.mode %q reports the clusters your own kubeconfig reaches and must listen on a loopback address, got %q", AuthKubeconfig, mhost))
		}
	}
	return errors.Join(errs...)
}

func (o OIDC) validate() []error {
	var errs []error
	if o.Provider != ProviderGoogle {
		errs = append(errs, fmt.Errorf("auth.oidc.provider: %q is not supported, one of [%s]", o.Provider, ProviderGoogle))
	}
	if o.ClientID == "" {
		errs = append(errs, errors.New("auth.oidc.clientID: required, the OAuth client's ID"))
	}
	if o.ClientSecret == "" {
		errs = append(errs, fmt.Errorf("auth.oidc: the OAuth client secret must be in $%s, or in the file $%s names", EnvOIDCClientSecret, EnvOIDCClientSecretFile))
	}
	// Session cookies are Secure, so plain http only works on this machine.
	if u, err := url.Parse(o.PublicURL); err != nil || u.Host == "" || u.Path != "" && u.Path != "/" ||
		u.Scheme != "https" && !(u.Scheme == "http" && isLoopback(u.Hostname())) {
		errs = append(errs, fmt.Errorf("auth.oidc.publicURL: %q must be an https URL with no path, such as https://idp.example.com (http only on localhost)", o.PublicURL))
	}
	for _, d := range o.AllowedDomains {
		if d == "" || strings.ContainsAny(d, "@/ ") {
			errs = append(errs, fmt.Errorf("auth.oidc.allowedDomains: %q must be a domain, such as example.com", d))
		}
	}
	if o.SessionMaxAge <= 0 {
		errs = append(errs, fmt.Errorf("auth.oidc.sessionMaxAge: must be a positive duration such as 12h, got %q", o.SessionMaxAge))
	}
	if name := o.SessionStore.Secret; name != "" {
		if !dns1123Subdomain.MatchString(name) || len(name) > 253 {
			errs = append(errs, fmt.Errorf("auth.oidc.sessionStore.secret: %q must be a Secret's name, such as kubernetic-sessions", name))
		}
		// Without the store the key is unused, and may be there all the same.
		if len(o.SessionKey) < MinSessionKey {
			errs = append(errs, fmt.Errorf("auth.oidc.sessionStore: the key that seals sessions must be in $%s, or in the file $%s names, and be at least %d characters (such as `openssl rand -base64 32` prints), got %d", EnvOIDCSessionKey, EnvOIDCSessionKeyFile, MinSessionKey, len(o.SessionKey)))
		}
	}
	return errs
}

// CallbackURL is where the IdP sends the browser back after sign-in.
func (o OIDC) CallbackURL() string {
	return strings.TrimSuffix(o.PublicURL, "/") + "/api/auth/callback"
}

func isLoopback(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// isWildcard is a host that listens on every address, and so on every other host's port too.
func isWildcard(host string) bool {
	ip := net.ParseIP(host)
	return host == "" || ip != nil && ip.IsUnspecified()
}
