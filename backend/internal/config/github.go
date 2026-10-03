package config

import (
	"bytes"
	"errors"
	"fmt"
	"net"
	"os"
	"regexp"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// The GitHub token comes from one of these, never application.yaml:
// EnvGitHubToken holds it, or EnvGitHubTokenFile names a file holding it,
// such as a mounted Secret, read again on every request to GitHub.
const (
	EnvGitHubToken     = "GITHUB_TOKEN"
	EnvGitHubTokenFile = "GITHUB_TOKEN_FILE"
)

// GitHubAPI configures `kubernetic-portal github`, the aggregated API server
// that serves GitHub's repositories and open pull requests. It runs apart
// from `serve`, with an application.yaml of its own.
type GitHubAPI struct {
	Server        GitHubServer         `yaml:"server"`
	Organizations []GitHubOrganization `yaml:"organizations"`
	Cache         GitHubCache          `yaml:"cache"`
	// Metrics is where Prometheus scrapes each repository's pull request
	// counts, on a listener apart from Server's; no address serves none.
	Metrics Metrics `yaml:"metrics"`
	// Token reads the token: from the environment, never from the file.
	Token func() (string, error) `yaml:"-"`
}

type GitHubServer struct {
	// Address to listen on, host:port. The Kubernetes API server reaches it
	// through the Service its APIService names.
	Address string `yaml:"address"`
	// CertFile and KeyFile are its serving certificate, which the APIService's
	// caBundle must verify. Read again when they change.
	CertFile string `yaml:"certFile"`
	KeyFile  string `yaml:"keyFile"`
}

// GitHubOrganization is an organization to serve, and the namespace its
// repositories and pull requests appear in: RBAC on that namespace is who
// may read them.
type GitHubOrganization struct {
	Owner     string `yaml:"owner"`
	Namespace string `yaml:"namespace"`
}

type GitHubCache struct {
	// TTL is how old GitHub's answer for an organization may get while
	// someone is asking: it is read again this often, in the background.
	// Each read costs a request per hundred repositories and per hundred
	// open pull requests.
	TTL time.Duration `yaml:"ttl"`
	// IdleAfter is how long after the last request those reads stop: with
	// nobody asking, GitHub isn't read at all. The next request is answered
	// with what was left and starts them again.
	IdleAfter time.Duration `yaml:"idleAfter"`
	// MaxAge is how old an answer may be served: past it, a request waits
	// for GitHub to be read instead.
	MaxAge time.Duration `yaml:"maxAge"`
}

// LoadGitHubAPI reads the file named by $CONFIG_FILE, or application.yaml, and validates it.
func LoadGitHubAPI() (GitHubAPI, error) {
	path := os.Getenv(EnvFile)
	if path == "" {
		path = DefaultFile
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return GitHubAPI{}, fmt.Errorf("read config (set %s to point elsewhere): %w", EnvFile, err)
	}
	c, err := ParseGitHubAPI(raw)
	if err != nil {
		return GitHubAPI{}, fmt.Errorf("config %s: %w", path, err)
	}
	return c, nil
}

// ParseGitHubAPI decodes and validates a config. Unknown fields are errors.
func ParseGitHubAPI(raw []byte) (GitHubAPI, error) {
	var c GitHubAPI
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	dec.KnownFields(true)
	if err := dec.Decode(&c); err != nil {
		return GitHubAPI{}, err
	}
	token, file := os.Getenv(EnvGitHubToken), os.Getenv(EnvGitHubTokenFile)
	c.Token = func() (string, error) {
		if file == "" {
			return token, nil
		}
		raw, err := os.ReadFile(file)
		if err != nil {
			return "", fmt.Errorf("$%s: %w", EnvGitHubTokenFile, err)
		}
		return strings.TrimSpace(string(raw)), nil
	}
	if token != "" && file != "" {
		return GitHubAPI{}, fmt.Errorf("set $%s or $%s, not both", EnvGitHubToken, EnvGitHubTokenFile)
	}
	return c, c.Validate()
}

// githubLogin is an organization's login: alphanumerics and single hyphens.
var githubLogin = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$`)

func (c GitHubAPI) Validate() error {
	var errs []error
	if _, port, err := net.SplitHostPort(c.Server.Address); err != nil || port == "" {
		errs = append(errs, fmt.Errorf("server.address: %q is not host:port", c.Server.Address))
	}
	if c.Server.CertFile == "" || c.Server.KeyFile == "" {
		errs = append(errs, errors.New("server.certFile and server.keyFile: required, the serving certificate the APIService's caBundle verifies"))
	}
	if a := c.Metrics.Address; a != "" {
		mhost, mport, err := net.SplitHostPort(a)
		host, port, _ := net.SplitHostPort(c.Server.Address)
		switch {
		case err != nil || mport == "":
			errs = append(errs, fmt.Errorf("metrics.address: %q is not host:port", a))
		case mport == port && (mhost == host || isWildcard(mhost) || isWildcard(host)):
			errs = append(errs, fmt.Errorf("metrics.address: %q must not be server.address's port: metrics are served apart from the API, which only the API server may call", a))
		}
	}
	if len(c.Organizations) == 0 {
		errs = append(errs, errors.New("organizations: at least one is required, such as [{owner: acme, namespace: github}]"))
	}
	owners := map[string]bool{}
	for i, o := range c.Organizations {
		if !githubLogin.MatchString(o.Owner) {
			errs = append(errs, fmt.Errorf("organizations[%d].owner: %q must be a GitHub organization's login", i, o.Owner))
		}
		if owners[strings.ToLower(o.Owner)] {
			errs = append(errs, fmt.Errorf("organizations[%d].owner: %q is listed twice", i, o.Owner))
		}
		owners[strings.ToLower(o.Owner)] = true
		if !dns1123.MatchString(o.Namespace) || len(o.Namespace) > 63 {
			errs = append(errs, fmt.Errorf("organizations[%d].namespace: %q must be a namespace's name (lowercase alphanumerics and '-')", i, o.Namespace))
		}
	}
	if c.Cache.TTL < 10*time.Second {
		errs = append(errs, fmt.Errorf("cache.ttl: must be at least 10s, such as 1m, got %q: GitHub allows a token 5000 requests an hour", c.Cache.TTL))
	}
	if c.Cache.IdleAfter < c.Cache.TTL {
		errs = append(errs, fmt.Errorf("cache.idleAfter: must be at least cache.ttl, such as 5m, got %q: it is how long after the last request GitHub stops being read", c.Cache.IdleAfter))
	}
	if c.Cache.MaxAge < c.Cache.IdleAfter {
		errs = append(errs, fmt.Errorf("cache.maxAge: must be at least cache.idleAfter, such as 24h, got %q: an answer older than it makes a request wait for GitHub", c.Cache.MaxAge))
	}
	if c.Token != nil {
		token, err := c.Token()
		switch {
		case err != nil:
			errs = append(errs, err)
		case token == "":
			errs = append(errs, fmt.Errorf("the GitHub token must be in $%s, or in the file $%s names", EnvGitHubToken, EnvGitHubTokenFile))
		}
	}
	return errors.Join(errs...)
}
