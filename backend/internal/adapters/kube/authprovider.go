package kube

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"

	// Registers the kubeconfig's `auth-provider: oidc`, as kubectl does.
	_ "k8s.io/client-go/plugin/pkg/client/auth/oidc"
	"k8s.io/client-go/rest"
)

// useAuthProvider has cfg sign in through its kubeconfig user's
// `auth-provider`, if it has one. client-go would do it by itself, but the
// oidc plugin keeps one provider per server, issuer and client ID for as long
// as the process runs, whoever the user: right for kubectl, which reaches one
// context and exits. Here two users of one cluster would both act as the
// first, and a login renewed in a terminal would never be picked up. So
// providers are kept by user and by what the kubeconfig holds for them, which
// also has every cluster that user reaches share one, and refresh once.
func useAuthProvider(cfg *rest.Config, user string) error {
	if cfg.AuthProvider == nil {
		return nil
	}
	// Hashed, as it holds tokens. Maps are marshalled in the order of their keys.
	raw, err := json.Marshal(cfg.AuthProvider.Config)
	if err != nil {
		return fmt.Errorf("auth provider %s: %w", cfg.AuthProvider.Name, err)
	}
	// The plugin reads the address for nothing but its key.
	key := fmt.Sprintf("%s/%x", user, sha256.Sum256(raw))
	provider, err := rest.GetAuthProvider(key, cfg.AuthProvider, cfg.AuthConfigPersister)
	if err != nil {
		return err
	}
	cfg.AuthProvider, cfg.AuthConfigPersister = nil, nil
	cfg.Wrap(provider.WrapTransport)
	return nil
}
