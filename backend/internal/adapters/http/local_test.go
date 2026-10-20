package http

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLocalToken(t *testing.T) {
	const token = "s3cret"
	h := localOnly(token, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))
	cookie := &http.Cookie{Name: "kidp_local_8080", Value: token}
	for _, tc := range []struct {
		name, method, path string
		cookie             *http.Cookie
		want               int
		location           string
	}{
		{"page with the token: cookie set, token gone", "GET", "/r/hub/pods?token=s3cret&x=1", nil, http.StatusFound, "/r/hub/pods?x=1"},
		{"page with a wrong token", "GET", "/?token=nope", nil, http.StatusUnauthorized, ""},
		{"page without the cookie", "GET", "/", nil, http.StatusUnauthorized, ""},
		{"static file without the cookie", "GET", "/assets/index.js", nil, http.StatusUnauthorized, ""},
		{"API without the cookie", "GET", "/api/config", nil, http.StatusUnauthorized, ""},
		{"the token is no way into the API", "GET", "/api/config?token=s3cret", nil, http.StatusUnauthorized, ""},
		{"API with the cookie", "POST", "/api/clusters/hub/login", cookie, http.StatusTeapot, ""},
		{"page with the cookie", "GET", "/docs", cookie, http.StatusTeapot, ""},
		{"another portal's cookie", "GET", "/api/config", &http.Cookie{Name: "kidp_local_9090", Value: token}, http.StatusUnauthorized, ""},
		{"a wrong cookie", "GET", "/api/config", &http.Cookie{Name: "kidp_local_8080", Value: "s3cre"}, http.StatusUnauthorized, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(tc.method, "http://127.0.0.1:8080"+tc.path, nil)
			if tc.cookie != nil {
				r.AddCookie(tc.cookie)
			}
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != tc.want {
				t.Fatalf("status = %d, want %d", w.Code, tc.want)
			}
			if tc.location != "" {
				if got := w.Header().Get("Location"); got != tc.location {
					t.Errorf("Location = %q, want %q", got, tc.location)
				}
				set := w.Result().Cookies()
				if len(set) != 1 || set[0].Name != "kidp_local_8080" || set[0].Value != token || !set[0].HttpOnly || set[0].SameSite != http.SameSiteStrictMode {
					t.Errorf("cookies = %+v, want kidp_local_8080, HttpOnly, SameSite=Strict", set)
				}
			}
		})
	}
}

// Without a token, local mode answers what it always did: loopback, same origin.
func TestLocalOnlyWithoutToken(t *testing.T) {
	h := localOnly("", http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {}))
	for _, tc := range []struct {
		host, origin string
		want         int
	}{
		{"127.0.0.1:8080", "", http.StatusOK},
		{"127.0.0.1:8080", "http://127.0.0.1:8080", http.StatusOK},
		{"127.0.0.1:8080", "http://evil.example", http.StatusForbidden},
		{"evil.example:8080", "", http.StatusForbidden},
	} {
		r := httptest.NewRequest("GET", "/api/config", nil)
		r.Host = tc.host
		if tc.origin != "" {
			r.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("Host %s, Origin %q: status = %d, want %d", tc.host, tc.origin, w.Code, tc.want)
		}
	}
}
