package config

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWatch(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "application.yaml")
	// Renamed into place, as Kubernetes swaps a mounted ConfigMap: written in
	// place, the watch may read the file while it is empty, which is a valid
	// config (the defaults) and gets applied.
	write := func(s string) {
		tmp := filepath.Join(dir, "application.yaml.tmp")
		if err := os.WriteFile(tmp, []byte(s), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Rename(tmp, path); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv(EnvFile, path)
	write(valid)
	current, err := Load()
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	applied := make(chan Config, 10)
	go Watch(ctx, current, 5*time.Millisecond, slog.New(slog.NewTextHandler(io.Discard, nil)), func(c Config) error {
		applied <- c
		return nil
	})
	expect := func(what string, want bool) Config {
		t.Helper()
		select {
		case c := <-applied:
			if !want {
				t.Fatalf("%s: applied %+v", what, c)
			}
			return c
		case <-time.After(100 * time.Millisecond):
			if want {
				t.Fatalf("%s: not applied", what)
			}
			return Config{}
		}
	}

	expect("unchanged", false)
	write(strings.Replace(valid, "timeout: 10s", "timeout: 20s", 1))
	if c := expect("changed", true); c.FanOut.Timeout != 20*time.Second {
		t.Fatalf("got %v", c.FanOut.Timeout)
	}
	expect("applied once", false)
	write(strings.Replace(valid, "timeout: 10s", "timeout: 0s", 1))
	expect("invalid", false)
	write(strings.Replace(valid, "timeout: 10s", "timeout: 30s", 1))
	expect("valid again", true)
}

func TestSecretFromFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "secret")
	if err := os.WriteFile(file, []byte("s3cret\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(EnvOIDCClientSecret, "")
	t.Setenv(EnvOIDCClientSecretFile, file)
	c, err := Parse([]byte(validOIDC))
	if err != nil || c.Auth.OIDC.ClientSecret != "s3cret" {
		t.Fatalf("got %q, %v", c.Auth.OIDC.ClientSecret, err)
	}

	t.Setenv(EnvOIDCClientSecret, "other")
	if _, err := Parse([]byte(validOIDC)); err == nil || !strings.Contains(err.Error(), "not both") {
		t.Fatalf("both set: %v", err)
	}
}
