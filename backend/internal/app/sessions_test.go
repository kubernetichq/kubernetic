package app

import (
	"context"
	"errors"
	"net/url"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

type fakeIdP struct {
	nonce    string
	verifier string
	// refuse is a domain it no longer admits.
	refuse string
	// refresh is the refresh token of the credentials it issues.
	refresh string
}

func (f *fakeIdP) Admit(id Identity) error {
	if id.Domain == f.refuse {
		return domain.Forbidden("%s may not sign in", id.Email)
	}
	return nil
}

func (f *fakeIdP) AuthURL(state, nonce, verifier string) string {
	f.nonce, f.verifier = nonce, verifier
	return "https://idp.test/auth?state=" + url.QueryEscape(state)
}

func (f *fakeIdP) Exchange(_ context.Context, code, verifier, nonce string) (Identity, Credential, error) {
	if code != "good" || verifier != f.verifier || nonce != f.nonce {
		return Identity{}, nil, domain.Forbidden("bad exchange")
	}
	return Identity{Subject: "1", Email: "me@example.com", Domain: "example.com"}, &fakeCred{token: "t", refresh: f.refresh}, nil
}

func (f *fakeIdP) Restore(refresh string) Credential {
	return &fakeCred{token: "restored with " + refresh, refresh: refresh}
}

type fakeCred struct {
	token   string
	refresh string
	err     error
}

func (c *fakeCred) RefreshToken() string { return c.refresh }

func (c *fakeCred) BearerToken(context.Context) (string, error) { return c.token, c.err }

func TestSessionsLogin(t *testing.T) {
	ctx := context.Background()
	var ended []string
	s := NewSessions(&fakeIdP{}, time.Hour, func(id string) { ended = append(ended, id) })

	loginID, _ := s.BeginLogin("/clusters/hub")
	sid, redirect, err := s.CompleteLogin(ctx, loginID, loginID, "good")
	if err != nil {
		t.Fatal(err)
	}
	if redirect != "/clusters/hub" {
		t.Fatalf("redirect %q", redirect)
	}
	c, err := s.Caller(ctx, sid)
	if err != nil || c.ID != sid {
		t.Fatalf("caller %+v, %v", c, err)
	}
	if tok, _ := c.Credential.BearerToken(ctx); tok != "t" {
		t.Fatalf("token %q", tok)
	}

	// A login can't be completed twice.
	if _, _, err := s.CompleteLogin(ctx, loginID, loginID, "good"); domain.StatusOf(err) != 400 {
		t.Fatalf("replayed login: %v", err)
	}

	s.Logout(sid)
	if _, err := s.Caller(ctx, sid); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("after logout: %v", err)
	}
	if len(ended) != 1 || ended[0] != sid {
		t.Fatalf("ended %v", ended)
	}
}

func TestSessionsRefuse(t *testing.T) {
	ctx := context.Background()
	s := NewSessions(&fakeIdP{}, time.Hour, nil)

	// State that isn't the browser's own login: begun elsewhere (login CSRF).
	a, _ := s.BeginLogin("/")
	b, _ := s.BeginLogin("/")
	if _, _, err := s.CompleteLogin(ctx, a, b, "good"); domain.StatusOf(err) != 400 {
		t.Fatalf("mismatched state: %v", err)
	}

	// The IdP refusing the exchange.
	c, _ := s.BeginLogin("/")
	if _, _, err := s.CompleteLogin(ctx, c, c, "bad"); domain.StatusOf(err) != 403 {
		t.Fatalf("bad code: %v", err)
	}

	// An expired sign-in.
	d, _ := s.BeginLogin("/")
	s.now = func() time.Time { return time.Now().Add(loginTimeout + time.Minute) }
	if _, _, err := s.CompleteLogin(ctx, d, d, "good"); domain.StatusOf(err) != 400 {
		t.Fatalf("expired login: %v", err)
	}
}

func TestSessionsEnd(t *testing.T) {
	ctx := context.Background()
	idp := &fakeIdP{}
	s := NewSessions(idp, time.Hour, nil)
	login := func() string {
		id, _ := s.BeginLogin("/")
		sid, _, err := s.CompleteLogin(ctx, id, id, "good")
		if err != nil {
			t.Fatal(err)
		}
		return sid
	}

	expired := login()
	s.now = func() time.Time { return time.Now().Add(2 * time.Hour) }
	if _, err := s.Caller(ctx, expired); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("expired session: %v", err)
	}

	s.now = time.Now
	revoked := login()
	s.sessions[revoked].cred.(*fakeCred).err = errors.New("invalid_grant")
	if _, err := s.Caller(ctx, revoked); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("revoked token: %v", err)
	}
	if _, ok := s.sessions[revoked]; ok {
		t.Fatal("session with a revoked token kept")
	}
}

func TestSafeRedirect(t *testing.T) {
	for in, want := range map[string]string{
		"/clusters/hub?x=1":  "/clusters/hub?x=1",
		"":                   "/",
		"https://evil.test/": "/",
		"//evil.test/":       "/",
		`/\evil.test`:        "/",
	} {
		if got := safeRedirect(in); got != want {
			t.Errorf("safeRedirect(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSessionsReconfigure(t *testing.T) {
	ctx := context.Background()
	var ended []string
	idp := &fakeIdP{}
	s := NewSessions(idp, time.Hour, nil)
	id, _ := s.BeginLogin("/")
	sid, _, err := s.CompleteLogin(ctx, id, id, "good")
	if err != nil {
		t.Fatal(err)
	}

	// The same domains: the session stays, and new sessions get the new age.
	s.Reconfigure(idp, 2*time.Hour, func(id string) { ended = append(ended, id) })
	if _, err := s.Caller(ctx, sid); err != nil || s.MaxAge() != 2*time.Hour {
		t.Fatalf("after reconfigure: %v, max age %v", err, s.MaxAge())
	}

	// Its domain removed: the session ends, and the new onEnd hears of it.
	s.Reconfigure(&fakeIdP{refuse: "example.com"}, time.Hour, func(id string) { ended = append(ended, id) })
	if _, err := s.Caller(ctx, sid); domain.AsError(err).Reason != "Unauthenticated" {
		t.Fatalf("refused domain kept: %v", err)
	}
	if len(ended) != 1 || ended[0] != sid {
		t.Fatalf("ended %v", ended)
	}
}
