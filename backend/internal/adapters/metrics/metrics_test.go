package metrics

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func scrape(t *testing.T, r *Registry, method string) (*http.Response, string) {
	t.Helper()
	rec := httptest.NewRecorder()
	r.Handler().ServeHTTP(rec, httptest.NewRequest(method, "/metrics", nil))
	body, _ := io.ReadAll(rec.Result().Body)
	return rec.Result(), string(body)
}

func TestClusterPhases(t *testing.T) {
	r := NewRegistry()
	r.SetClusterPhases(map[string]string{"prod-us": "Degraded", "hub": "Ready"})
	res, body := scrape(t, r, http.MethodGet)
	if res.StatusCode != http.StatusOK || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/plain; version=0.0.4") {
		t.Fatalf("got %d %q", res.StatusCode, res.Header.Get("Content-Type"))
	}
	want := `# HELP kubernetic_portal_cluster_phase Phase the cluster status controller last found each registered Cluster in: 1 for its phase, 0 for the others.
# TYPE kubernetic_portal_cluster_phase gauge
kubernetic_portal_cluster_phase{cluster="hub",phase="Ready"} 1
kubernetic_portal_cluster_phase{cluster="hub",phase="Degraded"} 0
kubernetic_portal_cluster_phase{cluster="hub",phase="Unreachable"} 0
kubernetic_portal_cluster_phase{cluster="prod-us",phase="Ready"} 0
kubernetic_portal_cluster_phase{cluster="prod-us",phase="Degraded"} 1
kubernetic_portal_cluster_phase{cluster="prod-us",phase="Unreachable"} 0
`
	if body != want {
		t.Errorf("got\n%s\nwant\n%s", body, want)
	}

	// A cluster no longer registered drops out.
	r.SetClusterPhases(map[string]string{"hub": "Unreachable"})
	if _, body := scrape(t, r, http.MethodGet); strings.Contains(body, "prod-us") || !strings.Contains(body, `{cluster="hub",phase="Unreachable"} 1`) {
		t.Errorf("got\n%s", body)
	}
}

func TestOnlyGet(t *testing.T) {
	if res, _ := scrape(t, NewRegistry(), http.MethodPost); res.StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("POST: got %d", res.StatusCode)
	}
}

func TestLabelEscaping(t *testing.T) {
	if got := label("a\"b\\c\nd"); got != `a\"b\\c\nd` {
		t.Errorf("got %q", got)
	}
}
