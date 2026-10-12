package http

import (
	"bytes"
	"log"
	"net/http"
	"net/http/httptest"
	"testing"
)

// A status after the first is dropped, not passed on for net/http to log as
// superfluous: Huma sends one when the caller leaves mid-answer.
func TestStatusOnce(t *testing.T) {
	var logged bytes.Buffer
	mux := http.NewServeMux()
	statusOnce{mux}.HandleFunc("GET /api/thing", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
		w.WriteHeader(499)
	})
	srv := httptest.NewUnstartedServer(mux)
	srv.Config.ErrorLog = log.New(&logged, "", 0)
	srv.Start()
	defer srv.Close()

	res, err := http.Get(srv.URL + "/api/thing")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusServiceUnavailable {
		t.Errorf("status = %d, want the first, 503", res.StatusCode)
	}
	srv.Close()
	if logged.Len() > 0 {
		t.Errorf("logged %q, want nothing", logged.String())
	}
}

func TestNoStore(t *testing.T) {
	h := noStore(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	for path, want := range map[string]string{
		"/api/clusters/hub/core/v1/secrets": "no-store",
		"/api/nope":                         "no-store",
		"/assets/index.js":                  "",
		"/":                                 "",
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if got := w.Header().Get("Cache-Control"); got != want {
			t.Errorf("%s: Cache-Control = %q, want %q", path, got, want)
		}
	}
}
