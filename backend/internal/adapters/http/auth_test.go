package http

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"testing/fstest"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

type testIdP struct{ nonce, verifier string }

func (f *testIdP) AuthURL(state, nonce, verifier string) string {
	f.nonce, f.verifier = nonce, verifier
	return "https://idp.test/auth?state=" + url.QueryEscape(state)
}

func (f *testIdP) Exchange(_ context.Context, code, verifier, nonce string) (app.Identity, app.Credential, error) {
	if code != "good" || verifier != f.verifier || nonce != f.nonce {
		return app.Identity{}, nil, domain.Forbidden("refused")
	}
	return app.Identity{Email: "me@example.com"}, testCred{}, nil
}

func (f *testIdP) Admit(app.Identity) error { return nil }

func (f *testIdP) Restore(string) app.Credential { return testCred{} }

type testCred struct{}

func (testCred) RefreshToken() string { return "" }

func (testCred) BearerToken(context.Context) (string, error) { return "t", nil }

// callerClusters answers every call with who it was made for, as a 418.
type callerClusters struct{}

func (callerClusters) Hub() string { return "hub" }
func (callerClusters) Client(ctx context.Context, _ string) (app.ClusterAPI, error) {
	c, ok := app.CallerFrom(ctx)
	if !ok {
		return nil, domain.Unauthenticated("no caller")
	}
	return nil, &domain.Error{Status: 418, Reason: "Caller", Message: c.ID}
}

func TestOIDCSignIn(t *testing.T) {
	sessions := app.NewSessions(&testIdP{}, time.Hour, nil)
	h := NewHandler(app.NewService(callerClusters{}, time.Second, nil), Options{
		UI:       fstest.MapFS{"index.html": {Data: []byte("<html>")}, "assets/app.js": {Data: []byte("js")}},
		AuthMode: "oidc", Sessions: sessions, PublicURL: "https://idp.example.com",
	})
	do := func(method, target string, cookies []*http.Cookie, header http.Header) *http.Response {
		r := httptest.NewRequest(method, target, nil)
		for _, c := range cookies {
			r.AddCookie(c)
		}
		for k, v := range header {
			r.Header[k] = v
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Result()
	}
	reason := func(res *http.Response) string {
		var e APIError
		_ = json.NewDecoder(res.Body).Decode(&e)
		return e.Reason
	}

	// Signed out: the API says so, a page load goes to sign in, static files
	// and the config are served.
	if res := do("GET", "/api/whoami", nil, nil); res.StatusCode != 401 || reason(res) != "Unauthenticated" {
		t.Fatalf("whoami signed out: %d", res.StatusCode)
	}
	if res := do("GET", "/clusters/hub?x=1", nil, nil); res.StatusCode != 302 || res.Header.Get("Location") != "/api/auth/login?redirect=%2Fclusters%2Fhub%3Fx%3D1" {
		t.Fatalf("page signed out: %d %s", res.StatusCode, res.Header.Get("Location"))
	}
	for _, p := range []string{"/assets/app.js", "/api/config"} {
		if res := do("GET", p, nil, nil); res.StatusCode != 200 {
			t.Fatalf("%s signed out: %d", p, res.StatusCode)
		}
	}

	// Sign in: off to the IdP with a login cookie, back with a session cookie.
	res := do("GET", "/api/auth/login?redirect=/clusters/hub", nil, nil)
	loc, _ := url.Parse(res.Header.Get("Location"))
	if res.StatusCode != 302 || loc.Host != "idp.test" {
		t.Fatalf("login: %d %s", res.StatusCode, loc)
	}
	login := res.Cookies()
	if len(login) != 1 || login[0].Name != loginCookie || !login[0].HttpOnly || !login[0].Secure {
		t.Fatalf("login cookie %+v", login)
	}
	state := loc.Query().Get("state")

	// Without the login cookie (a sign-in begun elsewhere), no session.
	if res := do("GET", "/api/auth/callback?code=good&state="+state, nil, nil); res.StatusCode != 400 {
		t.Fatalf("callback without login cookie: %d", res.StatusCode)
	}
	res = do("GET", "/api/auth/login?redirect=/clusters/hub", nil, nil)
	loc, _ = url.Parse(res.Header.Get("Location"))
	login, state = res.Cookies(), loc.Query().Get("state")
	res = do("GET", "/api/auth/callback?code=good&state="+state, login, nil)
	if res.StatusCode != 302 || res.Header.Get("Location") != "/clusters/hub" {
		t.Fatalf("callback: %d %s", res.StatusCode, res.Header.Get("Location"))
	}
	var session []*http.Cookie
	for _, c := range res.Cookies() {
		if c.Name == sessionCookie {
			session = append(session, c)
			// The cookie is an opaque ID, never the token itself.
			if !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Value == "t" {
				t.Fatalf("session cookie %+v", c)
			}
		}
	}
	if len(session) != 1 {
		t.Fatalf("callback cookies %+v", res.Cookies())
	}

	// Signed in: requests run as the session's caller.
	if res := do("GET", "/api/whoami", session, nil); res.StatusCode != 418 {
		t.Fatalf("whoami signed in: %d", res.StatusCode)
	}
	if res := do("GET", "/clusters/hub", session, nil); res.StatusCode != 200 {
		t.Fatalf("page signed in: %d", res.StatusCode)
	}
	// Another site's page can't use the session.
	if res := do("PATCH", "/api/clusters/hub/objects", session, http.Header{"Origin": {"https://evil.test"}}); res.StatusCode != 403 {
		t.Fatalf("cross-origin: %d", res.StatusCode)
	}

	// Signed out again.
	if res := do("POST", "/api/auth/logout", session, http.Header{"Origin": {"https://idp.example.com"}}); res.StatusCode != 204 {
		t.Fatalf("logout: %d", res.StatusCode)
	}
	if res := do("GET", "/api/whoami", session, nil); res.StatusCode != 401 {
		t.Fatalf("whoami after logout: %d", res.StatusCode)
	}
}
