// Package manifests embeds the IDP's CRDs and its seed: the built-ins it
// serves itself, and the AccessPolicies `kubernetic-portal install` creates.
//
// crds/ lives here. seed/ is copied from ui/src/seed at build
// time (make seed), so the seed the UI's fake backend runs on and the one the
// IDP serves and installs are the same files.
package manifests

import (
	"bytes"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"strings"

	"gopkg.in/yaml.v3"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

//go:embed crds/*.yaml all:seed
var files embed.FS

// SeedHub is the hub's name in the seed, which the fake backend's fleet uses.
// Load renames it to the configured hub.
const SeedHub = "mgmt-eu-west"

// ErrNoSeed is Load's error for a binary built without the seed.
var ErrNoSeed = errors.New("the seed is empty: this binary was built without it (run make seed before go build)")

// Load reads the bundle, naming the hub hub in the seed. AccessPolicies are
// the seed an install creates; everything else in it is built in.
func Load(hub string) (app.Bundle, error) {
	var b app.Bundle
	var err error
	if b.CRDs, err = load("crds", ""); err != nil {
		return b, err
	}
	seed, err := load("seed", hub)
	if err != nil {
		return b, err
	}
	if len(seed) == 0 {
		return b, ErrNoSeed
	}
	for _, o := range seed {
		if o.Kind() == "AccessPolicy" {
			b.Seed = append(b.Seed, o)
		} else {
			b.BuiltIns = append(b.BuiltIns, o)
		}
	}
	return b, nil
}

func load(dir, hub string) ([]domain.Object, error) {
	entries, err := fs.ReadDir(files, dir)
	if err != nil {
		return nil, err
	}
	var out []domain.Object
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".yaml") {
			continue
		}
		raw, err := files.ReadFile(path.Join(dir, e.Name()))
		if err != nil {
			return nil, err
		}
		if hub != "" {
			raw = bytes.ReplaceAll(raw, []byte(SeedHub), []byte(hub))
		}
		objs, err := parse(raw)
		if err != nil {
			return nil, fmt.Errorf("%s/%s: %w", dir, e.Name(), err)
		}
		out = append(out, objs...)
	}
	return out, nil
}

// parse reads a multi-document YAML stream, skipping empty documents.
func parse(raw []byte) ([]domain.Object, error) {
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	var out []domain.Object
	for {
		var obj map[string]any
		err := dec.Decode(&obj)
		if errors.Is(err, io.EOF) {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
		if obj == nil {
			continue
		}
		o := domain.Object(obj)
		if o.APIVersion() == "" || o.Kind() == "" || o.Name() == "" {
			return nil, fmt.Errorf("a document is missing apiVersion, kind or metadata.name")
		}
		out = append(out, o)
	}
}
