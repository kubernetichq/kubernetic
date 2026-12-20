package releases

import (
	"context"
	"errors"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

const latestJSON = `{
  "version": "5.2.0",
  "notes": "### Fixed\n\n- A thing.\n",
  "platforms": {
    "darwin-arm64": {
      "url": "https://github.com/kubernetichq/kubernetic/releases/download/v5.2.0/Kubernetic-5.2.0.dmg",
      "sha256": "60d4",
      "minimumOs": { "name": "macOS", "version": "11.0" }
    },
    "linux-amd64": {
      "url": "https://example.com/elsewhere",
      "sha256": "0f1f",
      "minimumOs": { "name": "glibc", "version": "2.38" }
    }
  },
  "aFieldFromLater": true
}`

func TestFeed(t *testing.T) {
	var asked *http.Request
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = r
		w.Write([]byte(latestJSON))
	}))
	defer srv.Close()

	r, err := NewFeed(srv.URL+"/desktop/latest.json", "v5.1.0", "desktop", "darwin-arm64").Latest(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	// Only the version, edition and platform: nothing that tells one install from another.
	want := url.Values{"version": {"5.1.0"}, "edition": {"desktop"}, "platform": {"darwin-arm64"}}
	if !reflect.DeepEqual(asked.URL.Query(), want) || asked.Header.Get("User-Agent") != "kubernetic/5.1.0" || asked.Header.Get("Cookie") != "" {
		t.Fatalf("asked %s with %v", asked.URL, asked.Header)
	}
	if r.Version != "5.2.0" || !strings.HasPrefix(r.Notes, "### Fixed") || r.URL != "https://github.com/kubernetichq/kubernetic/releases/tag/v5.2.0" {
		t.Fatalf("got %+v", r)
	}
	if d := r.Downloads["darwin-arm64"]; d.MinimumOS != "macOS 11.0" || !strings.HasSuffix(d.URL, "/v5.2.0/Kubernetic-5.2.0.dmg") {
		t.Fatalf("got %+v", d)
	}
	// A download anywhere but the Release's own assets is left out.
	if _, ok := r.Downloads["linux-amd64"]; ok {
		t.Fatalf("got %+v", r.Downloads)
	}
}

func TestFeedFails(t *testing.T) {
	for name, handler := range map[string]http.HandlerFunc{
		"over the daily limit": func(w http.ResponseWriter, r *http.Request) { http.Error(w, "1027", http.StatusTooManyRequests) },
		"not latest.json":      func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(`{"version": "latest"}`)) },
		"too large":            func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(strings.Repeat(" ", maxSize+1))) },
	} {
		srv := httptest.NewServer(handler)
		if _, err := NewFeed(srv.URL, "5.1.0", "portal", "linux-amd64").Latest(context.Background()); err == nil {
			t.Errorf("%s: want an error", name)
		}
		srv.Close()
	}
}

func TestCheckFile(t *testing.T) {
	f := CheckFile{Path: filepath.Join(t.TempDir(), "kubernetic", "update-check.json")}
	if _, err := f.Load(); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("want ErrNotExist before the first check, got %v", err)
	}
	at := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	r := domain.Release{Version: "5.2.0", Notes: "### Fixed", URL: "https://github.com/kubernetichq/kubernetic/releases/tag/v5.2.0", Downloads: map[string]domain.Download{
		"darwin-arm64": {URL: "https://github.com/kubernetichq/kubernetic/releases/download/v5.2.0/Kubernetic-5.2.0.dmg", MinimumOS: "macOS 11.0"},
	}}
	if err := f.Save(app.UpdateCheck{At: at, Release: r}); err != nil {
		t.Fatal(err)
	}
	got, err := f.Load()
	if err != nil || !got.At.Equal(at) || !reflect.DeepEqual(got.Release, r) {
		t.Fatalf("got %+v, %v", got, err)
	}
	if info, err := os.Stat(f.Path); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("want a file only its owner reads, got %v, %v", info.Mode(), err)
	}
	// A file edited by hand can't send the UI elsewhere.
	os.WriteFile(f.Path, []byte(`{"at":"2026-12-20T10:00:00Z","version":"5.2.0","url":"https://evil.example","downloads":{"darwin-arm64":{"url":"https://evil.example/x.dmg"}}}`), 0o600)
	got, err = f.Load()
	if err != nil || got.Release.URL != r.URL || len(got.Release.Downloads) != 0 {
		t.Fatalf("got %+v, %v", got, err)
	}
	os.WriteFile(f.Path, []byte(`{"version":"latest"}`), 0o600)
	if _, err := f.Load(); err == nil {
		t.Fatal("want an error for a file that is no update check")
	}
}
