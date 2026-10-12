package app

import "context"

// Credential is a signed-in user's credential for the clusters: the token
// their IdP issued, which each cluster verifies itself. The hub only relays it.
type Credential interface {
	// BearerToken is the current token, refreshed with the IdP when it has
	// expired. It fails once the IdP refuses to refresh it.
	BearerToken(ctx context.Context) (string, error)
	// RefreshToken is what the IdP makes the credential from again
	// (IdentityProvider.Restore), for a session kept through a restart.
	// Empty: it can't be kept.
	RefreshToken() string
}

// Caller is who a request acts for, in oidc mode: one signed-in session.
type Caller struct {
	// ID tells callers apart, and keys what is kept for one of them (their
	// cluster clients). It is the session's, not the user's.
	ID         string
	Credential Credential
}

type callerKey struct{}

// WithCaller is ctx acting for caller.
func WithCaller(ctx context.Context, caller Caller) context.Context {
	return context.WithValue(ctx, callerKey{}, caller)
}

// CallerFrom is the caller ctx acts for, if any.
func CallerFrom(ctx context.Context) (Caller, bool) {
	c, ok := ctx.Value(callerKey{}).(Caller)
	return c, ok
}
