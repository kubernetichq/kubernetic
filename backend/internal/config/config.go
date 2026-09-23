// Package config loads and validates application.yaml.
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

// EnvFile names the environment variable that overrides DefaultFile.
const (
	EnvFile     = "CONFIG_FILE"
	DefaultFile = "application.yaml"
)

// Auth modes. Only kubeconfig exists so far; oidc, where the hub relays each
// user's IdP token (docs/design/access-model.md), is what a shared deployment needs.
const AuthKubeconfig = "kubeconfig"

type Config struct {
	Server      Server      `yaml:"server"`
	Auth        Auth        `yaml:"auth"`
	Hub         Hub         `yaml:"hub"`
	Kubeconfig  Kubeconfig  `yaml:"kubeconfig"`
	KubeAPI     KubeAPI     `yaml:"kubeAPI"`
	FanOut      FanOut      `yaml:"fanOut"`
	Controllers Controllers `yaml:"controllers"`
}

type Server struct {
	// Address to listen on, host:port.
	Address string `yaml:"address"`
}

type Auth struct {
	Mode string `yaml:"mode"`
}

type Hub struct {
	// Name the hub cluster goes by in the IDP: in cluster queries, AccessPolicy
	// rules, and the hub's own `Cluster`.
	Name string `yaml:"name"`
}

// Kubeconfig is where kubeconfig mode finds clusters. The hub is Context; every
// other `Cluster` is reached through the kubeconfig context of the same name.
type Kubeconfig struct {
	// Path to the kubeconfig. Empty: $KUBECONFIG, else ~/.kube/config.
	Path string `yaml:"path"`
	// Context for the hub. Empty: the kubeconfig's current context.
	Context string `yaml:"context"`
	// Logins renew an expired login from the UI's "Sign in" button: the
	// command to run, by the credential plugin a kubeconfig user runs (its
	// executable's base name). The command must sign in without a terminal,
	// as `gcloud auth login` does through the browser.
	Logins map[string][]string `yaml:"logins"`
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

// Load reads the file named by $CONFIG_FILE, or application.yaml, and validates it.
func Load() (Config, error) {
	path := os.Getenv(EnvFile)
	if path == "" {
		path = DefaultFile
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return Config{}, fmt.Errorf("read config (set %s to point elsewhere): %w", EnvFile, err)
	}
	c, err := Parse(raw)
	if err != nil {
		return Config{}, fmt.Errorf("config %s: %w", path, err)
	}
	return c, nil
}

// Parse decodes and validates a config. Unknown fields are errors.
func Parse(raw []byte) (Config, error) {
	var c Config
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	dec.KnownFields(true)
	if err := dec.Decode(&c); err != nil {
		return Config{}, err
	}
	return c, c.Validate()
}

var dns1123 = regexp.MustCompile(`^[a-z0-9]([-a-z0-9]*[a-z0-9])?$`)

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
	case "":
		errs = append(errs, errors.New("auth.mode: required, one of [kubeconfig]"))
	default:
		errs = append(errs, fmt.Errorf("auth.mode: %q is not supported, one of [kubeconfig]", c.Auth.Mode))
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
	return errors.Join(errs...)
}

func isLoopback(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
