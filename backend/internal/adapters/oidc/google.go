// Package oidc signs users in with an OpenID Connect IdP. Only Google so far;
// docs/design/identity-providers.md designs the others.
package oidc

import (
	"context"
	"fmt"
	"slices"
	"strings"

	gooidc "github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

const googleIssuer = "https://accounts.google.com"

// GoogleScopes are what the IDP asks Google for. cloud-platform is what GKE
// needs to accept the access token, as for `gcloud`: GKE maps it to the
// user's email, for IAM and RBAC to decide.
var GoogleScopes = []string{gooidc.ScopeOpenID, "email", "profile", "https://www.googleapis.com/auth/cloud-platform"}

// Google signs users in with Google accounts. The access token it gets is the
// user's credential for GKE clusters, which verify it with Google themselves.
type Google struct {
	oauth    oauth2.Config
	verifier *gooidc.IDTokenVerifier
	// domains are the Workspace domains allowed to sign in; empty: any.
	domains []string
}

var _ app.IdentityProvider = (*Google)(nil)

// NewGoogle discovers Google's endpoints and keys. The browser comes back to
// redirectURL, which the OAuth client clientID must allow.
func NewGoogle(ctx context.Context, clientID, clientSecret, redirectURL string, domains []string) (*Google, error) {
	provider, err := gooidc.NewProvider(ctx, googleIssuer)
	if err != nil {
		return nil, fmt.Errorf("discover Google's OpenID configuration: %w", err)
	}
	return &Google{
		oauth: oauth2.Config{
			ClientID: clientID, ClientSecret: clientSecret, RedirectURL: redirectURL,
			Endpoint: provider.Endpoint(), Scopes: GoogleScopes,
		},
		verifier: provider.Verifier(&gooidc.Config{ClientID: clientID}),
		domains:  domains,
	}, nil
}

func (g *Google) AuthURL(state, nonce, verifier string) string {
	opts := []oauth2.AuthCodeOption{
		gooidc.Nonce(nonce),
		oauth2.S256ChallengeOption(verifier),
		// A refresh token, so a session outlives the hour an access token
		// lasts. Google only issues one with consent, so ask each sign-in.
		oauth2.AccessTypeOffline,
		oauth2.SetAuthURLParam("prompt", "consent"),
	}
	if len(g.domains) == 1 {
		// Offers that domain's accounts only; the ID token is still checked.
		opts = append(opts, oauth2.SetAuthURLParam("hd", g.domains[0]))
	}
	return g.oauth.AuthCodeURL(state, opts...)
}

type googleClaims struct {
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
	// HostedDomain is the user's Workspace domain; empty for a consumer account.
	HostedDomain string `json:"hd"`
}

func (g *Google) Exchange(ctx context.Context, code, verifier, nonce string) (app.Identity, app.Credential, error) {
	tok, err := g.oauth.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		return app.Identity{}, nil, domain.Unauthorized("Google refused the sign-in: %v", err)
	}
	raw, _ := tok.Extra("id_token").(string)
	if raw == "" {
		return app.Identity{}, nil, domain.Unauthorized("Google sent no ID token")
	}
	idt, err := g.verifier.Verify(ctx, raw)
	if err != nil {
		return app.Identity{}, nil, domain.Unauthorized("Google's ID token is not valid: %v", err)
	}
	if idt.Nonce != nonce {
		return app.Identity{}, nil, domain.Unauthorized("Google's ID token is for another sign-in")
	}
	var c googleClaims
	if err := idt.Claims(&c); err != nil {
		return app.Identity{}, nil, domain.Unauthorized("Google's ID token: %v", err)
	}
	if !c.EmailVerified {
		return app.Identity{}, nil, domain.Forbidden("%s is not a verified email address", c.Email)
	}
	identity := app.Identity{Subject: idt.Subject, Email: c.Email, Name: c.Name, Domain: c.HostedDomain}
	if err := g.Admit(identity); err != nil {
		return app.Identity{}, nil, err
	}
	// Refreshed with Google as it expires, one refresh at a time. Not bound
	// to this request's context, which ends before the session does.
	src := oauth2.ReuseTokenSource(tok, g.oauth.TokenSource(context.Background(), tok))
	return identity, tokenCredential{src: src, refresh: tok.RefreshToken}, nil
}

// Restore refreshes with Google on first use: there is no access token yet.
func (g *Google) Restore(refreshToken string) app.Credential {
	tok := &oauth2.Token{RefreshToken: refreshToken}
	return tokenCredential{src: oauth2.ReuseTokenSource(nil, g.oauth.TokenSource(context.Background(), tok)), refresh: refreshToken}
}

// Admit lets in accounts of the allowed Workspace domains, or any when none are set.
func (g *Google) Admit(id app.Identity) error {
	if len(g.domains) > 0 && !slices.Contains(g.domains, id.Domain) {
		return domain.Forbidden("%s may not sign in: only accounts of %s can", id.Email, strings.Join(g.domains, ", "))
	}
	return nil
}

// tokenCredential is an OAuth access token, refreshed as it expires.
type tokenCredential struct {
	src oauth2.TokenSource
	// refresh is the token src refreshes with. Google keeps it the same for
	// as long as it lasts; an IdP that rotates it would need the new one kept.
	refresh string
}

func (t tokenCredential) RefreshToken() string { return t.refresh }

func (t tokenCredential) BearerToken(context.Context) (string, error) {
	tok, err := t.src.Token()
	if err != nil {
		return "", err
	}
	return tok.AccessToken, nil
}
