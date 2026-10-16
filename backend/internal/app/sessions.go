package app

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// IdentityProvider signs users in (oidc mode): the authorization code flow
// with PKCE, against one IdP.
type IdentityProvider interface {
	// AuthURL is where to send the browser to sign in. state comes back with
	// the code; nonce must be in the ID token; verifier's S256 challenge goes
	// along, so only who holds verifier can redeem the code.
	AuthURL(state, nonce, verifier string) string
	// Exchange redeems the code for the user's tokens, checks the ID token
	// (signature, audience, nonce) and that the user may sign in at all. Fails
	// with a 403 domain error for a user outside the allowed domains.
	Exchange(ctx context.Context, code, verifier, nonce string) (Identity, Credential, error)
	// Admit fails with a 403 domain error for an identity that may not sign
	// in (outside the allowed domains). Exchange applies it; so does
	// Reconfigure, to the sessions already signed in.
	Admit(Identity) error
	// Restore is the credential of a session kept through a restart, from
	// its Credential's RefreshToken. Nothing is asked of the IdP until the
	// credential is used, which fails if the IdP no longer refreshes it.
	Restore(refreshToken string) Credential
}

// Identity is who signed in, as the IdP says.
type Identity struct {
	Subject string
	Email   string
	Name    string
	// Domain is the organization the IdP places them in: a Google
	// Workspace's domain, empty for a consumer account.
	Domain string
}

// loginTimeout is how long a sign-in may take between leaving for the IdP and coming back.
const loginTimeout = 10 * time.Minute

// Sessions keeps signed-in users' tokens on the server (a backend for the
// frontend): the browser holds only a random session ID, in an HttpOnly
// cookie, and never a token. Sessions live in memory, so a restart signs
// everyone out, unless Keep gives them a store; either way one replica
// serves them all.
type Sessions struct {
	now func() time.Time

	mu     sync.Mutex
	idp    IdentityProvider
	maxAge time.Duration
	// onEnd is told when a session ends, to drop what was kept for it.
	onEnd    func(id string)
	pending  map[string]pendingLogin
	sessions map[string]*session

	// What Keep set, if it was called; see sessionstore.go.
	store SessionStore
	key   []byte
	log   *slog.Logger
	// unsaved are the records the store doesn't hold yet, and unremoved the
	// ones of ended sessions it may still hold, both by record name: what
	// flush owes the store. Until it takes them, memory is what counts.
	unsaved   map[string][]byte
	unremoved map[string]bool
	// flushing is held by the one flush writing to the store, restoring by
	// the one request reading a session back from it.
	flushing, restoring sync.Mutex
	// flushErr is the last failure logged, not to repeat it every pass.
	flushErr string
}

type pendingLogin struct {
	nonce, verifier, redirect string
	expires                   time.Time
}

type session struct {
	identity Identity
	cred     Credential
	expires  time.Time
}

// NewSessions signs users in with idp, for maxAge each. onEnd is called with
// the ID of every session that ends: signed out, expired or refused a token.
func NewSessions(idp IdentityProvider, maxAge time.Duration, onEnd func(id string)) *Sessions {
	return &Sessions{idp: idp, maxAge: maxAge, onEnd: onEnd, now: time.Now,
		pending: map[string]pendingLogin{}, sessions: map[string]*session{}}
}

// MaxAge is how long a new session lasts.
func (s *Sessions) MaxAge() time.Duration {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.maxAge
}

// Reconfigure applies a changed config without signing anyone out: sign-ins
// from now on use idp and last maxAge, and onEnd is told of sessions that end.
// Sessions idp no longer admits (their domain was removed) end now. The
// others keep their expiry and their credential, which refreshes with the
// client it was issued to.
func (s *Sessions) Reconfigure(idp IdentityProvider, maxAge time.Duration, onEnd func(id string)) {
	var refused []string
	s.mu.Lock()
	s.idp, s.maxAge, s.onEnd = idp, maxAge, onEnd
	for id, sess := range s.sessions {
		if idp.Admit(sess.identity) != nil {
			refused = append(refused, id)
		}
	}
	s.mu.Unlock()
	for _, id := range refused {
		s.Logout(id)
	}
}

// BeginLogin starts a sign-in that returns to redirect, a path on the IDP. It
// returns the login's ID, which the browser must bring back (in a cookie) for
// the sign-in to complete, and where to send the browser.
func (s *Sessions) BeginLogin(redirect string) (id, authURL string) {
	id, nonce, verifier := randomID(), randomID(), randomID()
	s.mu.Lock()
	s.prune()
	s.pending[id] = pendingLogin{nonce: nonce, verifier: verifier, redirect: safeRedirect(redirect), expires: s.now().Add(loginTimeout)}
	idp := s.idp
	s.mu.Unlock()
	return id, idp.AuthURL(id, nonce, verifier)
}

// CompleteLogin finishes the sign-in loginID began, with what the IdP sent
// back: state must be loginID, so that a sign-in someone else began can't be
// completed in this browser. It returns the new session's ID and the path to
// go back to.
func (s *Sessions) CompleteLogin(ctx context.Context, loginID, state, code string) (sessionID, redirect string, err error) {
	s.mu.Lock()
	p, ok := s.pending[state]
	delete(s.pending, state)
	idp := s.idp
	s.mu.Unlock()
	if !ok || loginID != state || s.now().After(p.expires) {
		return "", "", domain.BadRequest("this sign-in expired or was begun in another browser: sign in again")
	}
	identity, cred, err := idp.Exchange(ctx, code, p.verifier, p.nonce)
	if err != nil {
		return "", "", err
	}
	sessionID = randomID()
	s.mu.Lock()
	sess := &session{identity: identity, cred: cred, expires: s.now().Add(s.maxAge)}
	s.sessions[sessionID] = sess
	s.mu.Unlock()
	s.save(sessionID, sess)
	return sessionID, p.redirect, nil
}

// Caller is who session id acts for. It fails with a 401 Unauthenticated
// domain error when there is no such session, it expired, or the IdP no
// longer refreshes its token, and ends the session then. A session only the
// store holds (kept through a restart) is read back first, which fails with
// a 503 while the store can't be read.
func (s *Sessions) Caller(ctx context.Context, id string) (Caller, error) {
	s.mu.Lock()
	sess, ok := s.sessions[id]
	s.mu.Unlock()
	if !ok {
		var err error
		if sess, err = s.restore(ctx, id); err != nil {
			return Caller{}, err
		}
	}
	if s.now().After(sess.expires) {
		s.Logout(id)
		return Caller{}, domain.Unauthenticated("your session expired: sign in again")
	}
	if _, err := sess.cred.BearerToken(ctx); err != nil {
		s.Logout(id)
		return Caller{}, domain.Unauthenticated("your sign-in is no longer valid (%v): sign in again", err)
	}
	return Caller{ID: id, Credential: sess.cred}, nil
}

// Logout ends session id, if there is one, in the store too.
func (s *Sessions) Logout(id string) {
	s.mu.Lock()
	_, ok := s.sessions[id]
	delete(s.sessions, id)
	onEnd := s.onEnd
	s.mu.Unlock()
	// Whether or not it is in memory: the store may hold it since a restart.
	s.remove(id)
	if ok && onEnd != nil {
		onEnd(id)
	}
}

// Run ends expired sessions every interval, until ctx ends, and gives the
// store what it hasn't taken yet.
func (s *Sessions) Run(ctx context.Context, interval time.Duration) {
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		var expired []string
		s.mu.Lock()
		s.prune()
		for id, sess := range s.sessions {
			if s.now().After(sess.expires) {
				expired = append(expired, id)
			}
		}
		s.mu.Unlock()
		for _, id := range expired {
			s.Logout(id)
		}
		s.sweep(ctx)
	}
}

// prune drops sign-ins never completed. s.mu must be held.
func (s *Sessions) prune() {
	for id, p := range s.pending {
		if s.now().After(p.expires) {
			delete(s.pending, id)
		}
	}
}

// safeRedirect is redirect if it is a path on this server, else "/": after
// sign-in the browser never leaves for a URL someone put in a link.
func safeRedirect(redirect string) string {
	if !strings.HasPrefix(redirect, "/") || strings.HasPrefix(redirect, "//") || strings.HasPrefix(redirect, "/\\") {
		return "/"
	}
	return redirect
}

// randomID is 256 random bits, URL-safe; long enough for a PKCE verifier too.
func randomID() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}
