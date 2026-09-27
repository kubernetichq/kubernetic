package http

import (
	"context"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// Cookies of oidc mode. Both are HttpOnly: the browser's JS never sees them.
const (
	// sessionCookie holds the session's random ID; the tokens stay on the server.
	sessionCookie = "kidp_session"
	// loginCookie ties a sign-in to the browser that began it.
	loginCookie = "kidp_login"
	loginPath   = "/api/auth"
)

// redirect is a 302 to Location, setting cookies on the way.
type redirect struct {
	Status    int
	Location  string        `header:"Location"`
	SetCookie []http.Cookie `header:"Set-Cookie"`
}

type setCookies struct {
	SetCookie []http.Cookie `header:"Set-Cookie"`
}

func cookie(name, value, path string, maxAge time.Duration, secure bool) http.Cookie {
	c := http.Cookie{Name: name, Value: value, Path: path, HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode, MaxAge: int(maxAge.Seconds())}
	if maxAge < 0 {
		c.MaxAge = -1
	}
	return c
}

func registerAuth(api huma.API, sessions *app.Sessions, secure bool) {
	tags := []string{"Auth"}

	huma.Register(api, huma.Operation{
		OperationID: "sign-in", Method: http.MethodGet, Path: loginPath + "/login", Tags: tags,
		Summary:     "Sign in",
		Description: "Sends the browser to the IdP to sign in, and back to `redirect` (a path on the portal) once signed in. oidc mode only.",
	}, func(ctx context.Context, in *struct {
		Redirect string `query:"redirect" doc:"Path to return to." example:"/clusters/hub"`
	}) (*redirect, error) {
		id, authURL := sessions.BeginLogin(in.Redirect)
		return &redirect{Status: http.StatusFound, Location: authURL,
			SetCookie: []http.Cookie{cookie(loginCookie, id, loginPath, 10*time.Minute, secure)}}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "sign-in-callback", Method: http.MethodGet, Path: loginPath + "/callback", Tags: tags,
		Summary:     "Complete a sign-in",
		Description: "Where the IdP sends the browser back to. Starts a session, kept on the server, and returns to where the sign-in began.",
	}, func(ctx context.Context, in *struct {
		Code        string `query:"code"`
		State       string `query:"state"`
		Error       string `query:"error" doc:"Set by the IdP when the sign-in failed, e.g. access_denied."`
		LoginCookie string `cookie:"kidp_login"`
	}) (*redirect, error) {
		if in.Error != "" {
			return nil, toHTTP(domain.Unauthorized("the sign-in failed at the IdP: %s", in.Error))
		}
		id, to, err := sessions.CompleteLogin(ctx, in.LoginCookie, in.State, in.Code)
		if err != nil {
			return nil, toHTTP(err)
		}
		return &redirect{Status: http.StatusFound, Location: to, SetCookie: []http.Cookie{
			cookie(sessionCookie, id, "/", sessions.MaxAge(), secure),
			cookie(loginCookie, "", loginPath, -1, secure),
		}}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "sign-out", Method: http.MethodPost, Path: loginPath + "/logout", Tags: tags, DefaultStatus: http.StatusNoContent,
		Summary: "Sign out", Description: "Ends the session. The IdP's own sign-in is left alone.",
	}, func(ctx context.Context, in *struct {
		Session string `cookie:"kidp_session"`
	}) (*setCookies, error) {
		sessions.Logout(in.Session)
		return &setCookies{SetCookie: []http.Cookie{cookie(sessionCookie, "", "/", -1, secure)}}, nil
	})
}

// authenticate runs every request as the caller its session cookie names. An
// API call without one is a 401 Unauthenticated; a page load goes to sign in.
// What the browser needs before signing in is served to anyone: the sign-in
// itself, /api/config, the API's docs and the UI's static files.
func authenticate(sessions *app.Sessions, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if public(p) {
			next.ServeHTTP(w, r)
			return
		}
		var caller app.Caller
		c, err := r.Cookie(sessionCookie)
		if err == nil {
			caller, err = sessions.Caller(r.Context(), c.Value)
		} else {
			err = domain.Unauthenticated("not signed in")
		}
		if err != nil {
			if strings.HasPrefix(p, "/api/") {
				writeError(w, toHTTP(err).(*APIError))
				return
			}
			http.Redirect(w, r, loginPath+"/login?redirect="+url.QueryEscape(r.URL.RequestURI()), http.StatusFound)
			return
		}
		next.ServeHTTP(w, r.WithContext(app.WithCaller(r.Context(), caller)))
	})
}

func public(p string) bool {
	switch {
	case strings.HasPrefix(p, loginPath+"/"), p == "/api/config":
		return true
	case p == "/docs", strings.HasPrefix(p, "/openapi"), strings.HasPrefix(p, "/schemas/"):
		return true
	case strings.HasPrefix(p, "/api/"):
		return false
	}
	// A static file of the UI (/assets/…, /favicon.svg); every other path is
	// the app itself.
	return path.Ext(p) != ""
}

// sameOrigin refuses requests another site's page sends: their Origin, when
// the browser sets one, must be the IDP's own public URL. SameSite cookies
// already keep the session off them; this is the second lock.
func sameOrigin(publicURL string, next http.Handler) http.Handler {
	u, _ := url.Parse(publicURL)
	own := u.Scheme + "://" + u.Host
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if origin := r.Header.Get("Origin"); origin != "" && origin != own {
			writeError(w, &APIError{Status: http.StatusForbidden, Reason: "Forbidden", Message: "cross-origin requests are not allowed"})
			return
		}
		next.ServeHTTP(w, r)
	})
}
