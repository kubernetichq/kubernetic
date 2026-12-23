package kube

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
)

// idToken is an unsigned ID token of who, which expires in ttl.
func idToken(who string, ttl time.Duration) string {
	part := func(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }
	return part(`{"alg":"none"}`) + "." + part(fmt.Sprintf(`{"sub":%q,"exp":%d}`, who, time.Now().Add(ttl).Unix())) + ".sig"
}

// oidcFixture is an API server, an identity provider that renews any login
// with renewed, and a kubeconfig whose users sign in through it.
type oidcFixture struct {
	t        *testing.T
	path     string
	api, idp *httptest.Server
	mu       sync.Mutex // guards what follows
	bearer   string
	renewed  string
	refresh  string
	renewals int
	stuck    chan struct{}   // when set, the issuer answers once it is closed
	used     map[string]bool // refresh tokens already taken: each works once
}

func newOIDCFixture(t *testing.T) *oidcFixture {
	f := &oidcFixture{t: t, path: filepath.Join(t.TempDir(), "config"), used: map[string]bool{}}
	// TLS: client-go sends no credentials without it.
	f.api = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.bearer = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"gitVersion":"v1.36.0"}`))
	}))
	t.Cleanup(f.api.Close)
	f.idp = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if f.stuck != nil {
			<-f.stuck
		}
		if r.URL.Path == "/.well-known/openid-configuration" {
			_ = json.NewEncoder(w).Encode(map[string]string{"token_endpoint": f.idp.URL + "/token"})
			return
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		f.renewals++
		f.refresh = r.FormValue("refresh_token")
		if f.used[f.refresh] {
			http.Error(w, `{"error":"invalid_grant"}`, http.StatusBadRequest)
			return
		}
		f.used[f.refresh] = true
		_ = json.NewEncoder(w).Encode(map[string]string{
			"access_token": "access", "token_type": "Bearer", "id_token": f.renewed, "refresh_token": f.refresh + "+",
		})
	}))
	t.Cleanup(f.idp.Close)
	return f
}

// write saves a kubeconfig with a context named after each user, all of them
// on the one API server.
func (f *oidcFixture) write(tokens map[string]string) {
	f.t.Helper()
	cfg := clientcmdapi.NewConfig()
	cfg.Clusters["dev"] = &clientcmdapi.Cluster{
		Server:                   f.api.URL,
		CertificateAuthorityData: pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: f.api.Certificate().Raw}),
	}
	for user, token := range tokens {
		cfg.Contexts[user] = &clientcmdapi.Context{Cluster: "dev", AuthInfo: user}
		cfg.AuthInfos[user] = &clientcmdapi.AuthInfo{AuthProvider: &clientcmdapi.AuthProviderConfig{
			Name: "oidc",
			Config: map[string]string{
				"client-id": "kube", "client-secret": "kube", "idp-issuer-url": f.idp.URL,
				"id-token": token, "refresh-token": user + "-1",
			},
		}}
	}
	if err := clientcmd.WriteToFile(*cfg, f.path); err != nil {
		f.t.Fatal(err)
	}
}

func (f *oidcFixture) load() *KubeconfigClusters {
	f.t.Helper()
	k, err := NewKubeconfigContexts(f.path, nil, Limits{QPS: 50, Burst: 100}, nil)
	if err != nil {
		f.t.Fatal(err)
	}
	return k
}

// wantBearer asks the API server something as the user of the context name, and checks the
// token it got.
func (f *oidcFixture) wantBearer(k *KubeconfigClusters, name, token string) {
	f.t.Helper()
	api, err := k.Client(context.Background(), name)
	if err != nil {
		f.t.Fatal(err)
	}
	if _, err := api.(*Cluster).typed.Discovery().ServerVersion(); err != nil {
		f.t.Fatal(err)
	}
	if f.bearer != "Bearer "+token {
		f.t.Errorf("context %s sent %q, want the token %q", name, f.bearer, token)
	}
}

func TestOIDCAuthProviderKeepsUsersApart(t *testing.T) {
	f := newOIDCFixture(t)
	alice, admin := idToken("alice", time.Hour), idToken("admin", time.Hour)
	f.write(map[string]string{"alice": alice, "admin": admin})
	k := f.load()
	f.wantBearer(k, "alice", alice)
	f.wantBearer(k, "admin", admin)
}

func TestOIDCAuthProviderTakesALoginRenewedElsewhere(t *testing.T) {
	f := newOIDCFixture(t)
	first, second := idToken("alice", time.Hour), idToken("alice", 2*time.Hour)
	f.write(map[string]string{"alice": first})
	k := f.load()
	f.wantBearer(k, "alice", first)

	f.write(map[string]string{"alice": second})
	for range 2 { // a change counts once two reads agree
		if _, err := k.Reload(); err != nil {
			t.Fatal(err)
		}
	}
	f.wantBearer(k, "alice", second)
}

func TestOIDCAuthProviderRefreshesAnExpiredToken(t *testing.T) {
	f := newOIDCFixture(t)
	f.renewed = idToken("alice", time.Hour)
	f.write(map[string]string{"alice": idToken("alice", -time.Hour)})
	k := f.load()
	f.wantBearer(k, "alice", f.renewed)
	if f.refresh != "alice-1" {
		t.Errorf("refreshed with %q, want alice-1", f.refresh)
	}

	// Saved for kubectl, as an issuer may take a refresh token only once.
	saved, err := os.ReadFile(f.path)
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := clientcmd.Load(saved)
	if err != nil {
		t.Fatal(err)
	}
	got := cfg.AuthInfos["alice"].AuthProvider.Config
	if got["id-token"] != f.renewed || got["refresh-token"] != "alice-1+" {
		t.Errorf("the kubeconfig holds %v, want the renewed tokens", got)
	}

	// Reading back what it saved asks for no other token.
	for range 2 {
		if _, err := k.Reload(); err != nil {
			t.Fatal(err)
		}
	}
	f.wantBearer(k, "alice", f.renewed)
	if f.renewals != 1 {
		t.Errorf("refreshed %d times, want once", f.renewals)
	}
}

// The status controller probes every cluster at once, so their users' tokens
// are refreshed, and saved to the one kubeconfig, at once too.
func TestOIDCAuthProviderSavesUsersRefreshedAtOnce(t *testing.T) {
	f := newOIDCFixture(t)
	f.renewed = idToken("someone", time.Hour)
	tokens := map[string]string{}
	for i := range 8 {
		tokens[fmt.Sprintf("user%d", i)] = idToken("someone", -time.Hour)
	}
	f.write(tokens)
	k := f.load()
	var wg sync.WaitGroup
	for user := range tokens {
		wg.Go(func() {
			api, err := k.Client(context.Background(), user)
			if err == nil {
				_, err = api.(*Cluster).typed.Discovery().ServerVersion()
			}
			if err != nil {
				t.Errorf("%s: %v", user, err)
			}
		})
	}
	wg.Wait()
	cfg, err := clientcmd.LoadFromFile(f.path)
	if err != nil {
		t.Fatal(err)
	}
	for user := range tokens {
		if got, want := cfg.AuthInfos[user].AuthProvider.Config["refresh-token"], user+"-1+"; got != want {
			t.Errorf("%s: the kubeconfig holds refresh token %q, want %q", user, got, want)
		}
	}
}

func TestOIDCAuthProviderEndsWithTheRequestWhenTheIssuerHangs(t *testing.T) {
	f := newOIDCFixture(t)
	f.stuck = make(chan struct{})
	defer close(f.stuck)
	f.write(map[string]string{"alice": idToken("alice", -time.Hour)})
	k := f.load()
	api, err := k.Client(context.Background(), "alice")
	if err != nil {
		t.Fatal(err)
	}
	// The second waits for the first to have refreshed the token.
	for range 2 {
		ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
		start := time.Now()
		err := api.(*Cluster).typed.Discovery().RESTClient().Get().AbsPath("/version").Do(ctx).Error()
		cancel()
		if err == nil || time.Since(start) > 5*time.Second {
			t.Errorf("err %v after %s, want an error once the context is done", err, time.Since(start))
		}
	}
}

func TestOIDCAuthProviderKeepsTokensItCannotSave(t *testing.T) {
	f := newOIDCFixture(t)
	f.renewed = idToken("alice", time.Hour)
	f.write(map[string]string{"alice": idToken("alice", -time.Hour)})
	k := f.load()
	if err := os.Remove(f.path); err != nil {
		t.Fatal(err)
	}
	f.wantBearer(k, "alice", f.renewed)
	f.wantBearer(k, "alice", f.renewed)
	if f.renewals != 1 {
		t.Errorf("refreshed %d times, want once", f.renewals)
	}
}
