package manifests

import (
	"os"
	"path/filepath"
	"testing"

	"gopkg.in/yaml.v3"

	"github.com/kubernetichq/kubernetic/backend/internal/config"
)

const chart = "../../charts/kubernetic"

func readChart(t *testing.T, name string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(chart, name))
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// The Helm chart's config is a shared deployment's application.yaml, which
// gets no defaults from the binary: with only what an installer must fill in,
// the portal must start on it.
func TestChartConfig(t *testing.T) {
	var values struct {
		Config map[string]any `yaml:"config"`
	}
	if err := yaml.Unmarshal([]byte(readChart(t, "values.yaml")), &values); err != nil {
		t.Fatal(err)
	}
	oidc := values.Config["auth"].(map[string]any)["oidc"].(map[string]any)
	oidc["clientID"] = "123-abc.apps.googleusercontent.com"
	oidc["publicURL"] = "https://portal.example.com"
	raw, err := yaml.Marshal(values.Config)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv(config.EnvOIDCClientSecret, "s3cret")
	c, err := config.Parse(raw)
	if err != nil {
		t.Fatalf("the chart's config must be valid: %v", err)
	}
	if c.Auth.Mode != config.AuthOIDC || c.Updates.Check {
		t.Errorf("want oidc mode, with no update check unless asked for, got %+v", c)
	}
}
