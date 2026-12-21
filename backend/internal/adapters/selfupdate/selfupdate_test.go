package selfupdate

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var fileTime = time.Unix(0, 0)

func TestDownload(t *testing.T) {
	content := strings.Repeat("kubernetic", 100_000)
	sum := sha256.Sum256([]byte(content))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/app.dmg" {
			http.NotFound(w, r)
			return
		}
		http.ServeContent(w, r, "", fileTime, strings.NewReader(content))
	}))
	defer srv.Close()
	dir := t.TempDir()

	var last int
	path := filepath.Join(dir, "ok")
	if err := download(t.Context(), srv.URL+"/app.dmg", strings.ToUpper(hex.EncodeToString(sum[:])), path, func(p int) {
		if p <= last {
			t.Errorf("%d%% after %d%%", p, last)
		}
		last = p
	}); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(path); string(got) != content || last != 100 {
		t.Fatalf("%d bytes, %d%%", len(got), last)
	}
	if err := download(t.Context(), srv.URL+"/app.dmg", strings.Repeat("0", 64), filepath.Join(dir, "other"), func(int) {}); err == nil || !strings.Contains(err.Error(), "checksum") {
		t.Fatalf("another file was accepted: %v", err)
	}
	if err := download(t.Context(), srv.URL+"/gone.dmg", "", filepath.Join(dir, "gone"), func(int) {}); err == nil || !strings.Contains(err.Error(), "404") {
		t.Fatalf("got %v", err)
	}
}

func TestOlderThan(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"10.15.7", "11.0", true}, {"11.0", "11.0", false}, {"11", "11.0", false}, {"26.5.1", "11.0", false}, {"15.6", "15.6.1", true}} {
		if got, err := olderThan(c.a, c.b); err != nil || got != c.want {
			t.Errorf("olderThan(%s, %s) = %v, %v", c.a, c.b, got, err)
		}
	}
	if _, err := olderThan("beta", "11.0"); err == nil {
		t.Error("beta is no version")
	}
}
