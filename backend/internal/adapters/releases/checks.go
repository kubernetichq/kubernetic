package releases

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// CheckFile keeps the last update check that answered in a file (run
// locally: ~/.kubernetic/update-check.json), so the portal asks at most once
// a day however often it starts. The desktop app and the CLI on one machine
// share it. It holds when the check was and what latest.json said: nothing
// about the user.
type CheckFile struct {
	Path string
}

// DefaultCheckFile is where the portal keeps it run locally.
func DefaultCheckFile() (CheckFile, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return CheckFile{}, err
	}
	return CheckFile{Path: filepath.Join(home, ".kubernetic", "update-check.json")}, nil
}

type checkJSON struct {
	At        time.Time               `json:"at"`
	Version   string                  `json:"version"`
	Notes     string                  `json:"notes"`
	URL       string                  `json:"url"`
	Downloads map[string]downloadJSON `json:"downloads,omitempty"`
}

type downloadJSON struct {
	URL       string `json:"url"`
	SHA256    string `json:"sha256,omitempty"`
	MinimumOS string `json:"minimumOs,omitempty"`
}

func (f CheckFile) Load() (app.UpdateCheck, error) {
	data, err := os.ReadFile(f.Path)
	if err != nil {
		return app.UpdateCheck{}, err
	}
	var c checkJSON
	if err := json.Unmarshal(data, &c); err != nil {
		return app.UpdateCheck{}, fmt.Errorf("%s: %w", f.Path, err)
	}
	if _, ok := domain.ReleaseVersion(c.Version); !ok || c.At.IsZero() {
		return app.UpdateCheck{}, fmt.Errorf("%s: not an update check", f.Path)
	}
	r := domain.Release{Version: c.Version, Notes: c.Notes, URL: c.URL, Downloads: map[string]domain.Download{}}
	for p, d := range c.Downloads {
		r.Downloads[p] = domain.Download{URL: d.URL, SHA256: d.SHA256, MinimumOS: d.MinimumOS}
	}
	// What the feed would have left out (a download elsewhere), the file
	// can't bring in: someone else may write to it.
	return app.UpdateCheck{At: c.At, Release: Sanitize(r)}, nil
}

func (f CheckFile) Save(c app.UpdateCheck) error {
	out := checkJSON{At: c.At.UTC(), Version: c.Release.Version, Notes: c.Release.Notes, URL: c.Release.URL, Downloads: map[string]downloadJSON{}}
	for p, d := range c.Release.Downloads {
		out.Downloads[p] = downloadJSON{URL: d.URL, SHA256: d.SHA256, MinimumOS: d.MinimumOS}
	}
	data, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(f.Path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	// Written whole or not at all: another process may read it meanwhile.
	tmp, err := os.CreateTemp(dir, ".update-check-*.json")
	if err != nil {
		return err
	}
	_, werr := tmp.Write(append(data, '\n'))
	if err := errors.Join(werr, tmp.Close()); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	if err := os.Rename(tmp.Name(), f.Path); err != nil {
		os.Remove(tmp.Name())
		return err
	}
	return nil
}
