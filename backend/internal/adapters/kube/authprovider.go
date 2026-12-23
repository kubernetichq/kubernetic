package kube

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"

	utilnet "k8s.io/apimachinery/pkg/util/net"
	// Registers the kubeconfig's `auth-provider: oidc`, as kubectl does.
	_ "k8s.io/client-go/plugin/pkg/client/auth/oidc"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
)

// useAuthProvider has cfg sign in through its kubeconfig user's
// `auth-provider`, if it has one; file is the kubeconfig file the user is in.
// client-go would do it by itself, but as kubectl needs it, which reaches one
// context and exits, while here every context stays open:
//   - The oidc plugin keeps one provider per server, issuer and client ID,
//     whoever the user: two users of one cluster would both act as the first,
//     and a login renewed in a terminal would never be picked up. So providers
//     are kept by user and by what the kubeconfig holds for them, which also
//     has every cluster that user reaches share one, and refresh once.
//   - It saves refreshed tokens without waiting for another writer (see
//     tokenSaver).
//   - It waits on the issuer for as long as that takes (see boundedSignIn).
func useAuthProvider(cfg *rest.Config, user, file string) error {
	if cfg.AuthProvider == nil {
		return nil
	}
	// Hashed, as it holds tokens. Maps are marshalled in the order of their keys.
	raw, err := json.Marshal(cfg.AuthProvider.Config)
	if err != nil {
		return fmt.Errorf("auth provider %s: %w", cfg.AuthProvider.Name, err)
	}
	// The plugin reads the address for nothing but its key.
	key := fmt.Sprintf("%s/%s/%x", file, user, sha256.Sum256(raw))
	provider, err := rest.GetAuthProvider(key, cfg.AuthProvider, tokenSaver{user: user, file: file})
	if err != nil {
		return err
	}
	cfg.AuthProvider, cfg.AuthConfigPersister = nil, nil
	cfg.Wrap(func(rt http.RoundTripper) http.RoundTripper {
		return boundedSignIn{provider.WrapTransport(rt)}
	})
	return nil
}

// tokenSaver writes the tokens an auth provider refreshed to the kubeconfig
// file its user is in, for kubectl and the next start.
type tokenSaver struct{ user, file string }

// Persist never fails: the plugin would drop the new tokens, and an issuer
// that takes a refresh token only once has no use for the old ones any more.
// Those not saved still serve until the app is closed.
func (s tokenSaver) Persist(config map[string]string) error {
	if err := s.save(config); err != nil {
		slog.Warn("kubeconfig: refreshed tokens not saved", "user", s.user, "file", s.file, "err", err)
	}
	return nil
}

func (s tokenSaver) save(config map[string]string) error {
	if s.file == "" {
		return fmt.Errorf("no kubeconfig file holds user %q", s.user)
	}
	// Every cluster is probed at once, so several users' tokens are too.
	unlock, err := lockKubeconfig(s.file)
	if err != nil {
		return err
	}
	defer unlock()
	// The file as it is, not as it was merged: only the tokens change.
	cfg, err := clientcmd.LoadFromFile(s.file)
	if err != nil {
		return err
	}
	u, ok := cfg.AuthInfos[s.user]
	if !ok || u.AuthProvider == nil || u.AuthProvider.Config == nil {
		return fmt.Errorf("%s no longer has user %q with an auth provider", s.file, s.user)
	}
	for _, key := range []string{"id-token", "refresh-token"} {
		if v := config[key]; v != "" {
			u.AuthProvider.Config[key] = v
		}
	}
	return clientcmd.WriteToFile(*cfg, s.file)
}

// boundedSignIn ends a request when its context does, even while its auth
// provider waits on the issuer, which it does with no context of its own and
// one request at a time: an issuer that doesn't answer would hold every
// request of its users for good, and any fan-out they are part of.
type boundedSignIn struct{ rt http.RoundTripper }

var _ utilnet.RoundTripperWrapper = boundedSignIn{}

func (b boundedSignIn) WrappedRoundTripper() http.RoundTripper { return b.rt }

func (b boundedSignIn) RoundTrip(req *http.Request) (*http.Response, error) {
	type result struct {
		resp *http.Response
		err  error
	}
	done := make(chan result, 1)
	go func() {
		resp, err := b.rt.RoundTrip(req)
		done <- result{resp, err}
	}()
	select {
	case r := <-done:
		return r.resp, r.err
	case <-req.Context().Done():
		// Once it has its token, the request finds its context done and ends.
		go func() {
			if r := <-done; r.resp != nil {
				r.resp.Body.Close()
			}
		}()
		return nil, req.Context().Err()
	}
}
