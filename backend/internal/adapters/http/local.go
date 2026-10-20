package http

import (
	"crypto/rand"
	"crypto/subtle"
	"html"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Run locally, the portal acts with its user's credentials on every cluster.
// Loopback keeps other machines out and localOnly other sites, but not other
// processes on this machine, another user's included: one that can't read
// your kubeconfig can still reach your port. So the desktop app (and `serve
// --token`, to try it) makes a secret when it starts, and opens with a link
// that carries it (`?token=`). The
// browser that follows the link trades it for a cookie, HttpOnly (the page's
// scripts never see it) and SameSite=Strict, sent with every request,
// WebSockets included. A request without it is refused.
const (
	tokenParam = "token"
	// tokenCookie is followed by the server's port: cookies ignore ports, so
	// two portals on one machine would otherwise take each other's.
	tokenCookie = "kidp_local_"
	// tokenMaxAge keeps the cookie through a browser restart; a new server
	// has a new token, so it ends with the server anyway.
	tokenMaxAge = 30 * 24 * time.Hour
)

// NewLocalToken is a secret for one run of the portal: 260 random bits.
func NewLocalToken() string {
	return rand.Text() + rand.Text()
}

// LocalLink is where the portal at address opens, token and all: what a
// browser follows once to be let in.
func LocalLink(address, token string) string {
	return "http://" + address + "/?" + tokenParam + "=" + url.QueryEscape(token)
}

// localToken lets through requests that carry the token's cookie. A page
// loaded with the token sets it and loads again without it, so the token
// leaves the address bar and the history. Without the cookie, an API call is
// a 401 Unauthenticated (which the UI answers by going to sign in) and a page
// says where to open the portal from.
func localToken(token string, next http.Handler) http.Handler {
	want := []byte(token)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := tokenCookie + port(r.Host)
		if q := r.URL.Query(); q.Has(tokenParam) && isPageLoad(r) {
			if subtle.ConstantTimeCompare([]byte(q.Get(tokenParam)), want) != 1 {
				locked(w, "This link is from an earlier run of the portal, or for another one.")
				return
			}
			http.SetCookie(w, &http.Cookie{Name: name, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: int(tokenMaxAge.Seconds())})
			q.Del(tokenParam)
			to := *r.URL
			to.RawQuery = q.Encode()
			http.Redirect(w, r, to.RequestURI(), http.StatusFound)
			return
		}
		if c, err := r.Cookie(name); err == nil && subtle.ConstantTimeCompare([]byte(c.Value), want) == 1 {
			next.ServeHTTP(w, r)
			return
		}
		if isPageLoad(r) {
			locked(w, "")
			return
		}
		writeError(w, &APIError{Status: http.StatusUnauthorized, Reason: "Unauthenticated", Message: "open the portal from the link it started with"})
	})
}

// isPageLoad is a browser loading a page rather than the UI calling the API:
// any GET outside /api/, and the sign-in the UI goes to on a 401.
func isPageLoad(r *http.Request) bool {
	if r.Method != http.MethodGet {
		return false
	}
	return !strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == loginPath+"/login"
}

func port(host string) string {
	_, p, err := net.SplitHostPort(host)
	if err != nil {
		return "80"
	}
	return p
}

// locked is the page a browser without the cookie gets: no app, only where
// to open it from.
func locked(w http.ResponseWriter, why string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusUnauthorized)
	if why != "" {
		why = "<p>" + html.EscapeString(why) + "</p>"
	}
	_, _ = w.Write([]byte(`<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kubernetic Portal</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { max-width: 34rem; margin: 15vh auto; padding: 0 1rem; line-height: 1.5; }
  code { font-size: .95em; }
</style>
<h1>Kubernetic Portal</h1>
` + why + `
<p>The portal runs on this machine, as you, and answers only the browser it
was opened in. Open it from the Kubernetic Portal app, or from the link
<code>kubernetic-portal serve --token</code> printed when it started.</p>
`))
}
