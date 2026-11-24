package kube

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"golang.org/x/oauth2"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// OpenShift signs `oc login` in with a token of its OAuth server, which the
// kubeconfig keeps as is: no credential plugin renews it, so once it expires
// the cluster answers 401 to every request. Where the API server says it
// signs in through OpenShift's OAuth server, that 401 is a LoginRequired, and
// Login signs in again through the browser as `oc login --web` does, writing
// the new token in place of the old one.

// openShiftCLIClient is the OAuth client `oc login --web` signs in with: a
// public one, whose redirects OpenShift allows to any loopback port.
const openShiftCLIClient = "openshift-cli-client"

// oauthMetadata is what an OpenShift API server says of its OAuth server, at
// /.well-known/oauth-authorization-server (RFC 8414), to anyone.
type oauthMetadata struct {
	Issuer                string `json:"issuer"`
	AuthorizationEndpoint string `json:"authorization_endpoint"`
	TokenEndpoint         string `json:"token_endpoint"`
}

// openShiftOAuth finds out, once, whether a cluster signs in through
// OpenShift's OAuth server. Only a cluster reached with a token has one.
type openShiftOAuth struct {
	mu   sync.Mutex
	done bool // the server answered: meta is what it said, nil for none
	meta *oauthMetadata
}

// tokenUser tells whether user signs in with a token alone, as `oc login`
// writes it: nothing else could renew it.
func tokenUser(user *clientcmdapi.AuthInfo) bool {
	return user != nil && user.Token != "" && user.TokenFile == "" && user.Exec == nil &&
		user.AuthProvider == nil && user.ClientCertificate == "" && len(user.ClientCertificateData) == 0 &&
		user.Username == "" && user.Impersonate == ""
}

// openShiftOAuth is the cluster's OpenShift OAuth server, or nil when it has
// none or isn't reached with a token. Asked once the server answers; until
// then (it is unreachable), again each time.
func (c *Cluster) openShiftOAuth(ctx context.Context) *oauthMetadata {
	o := c.oauth
	if o == nil {
		return nil
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if !o.done {
		meta, err := discoverOAuth(ctx, c.config)
		if err == nil {
			o.done, o.meta = true, meta
		}
	}
	return o.meta
}

// discoverOAuth asks the API server at cfg for its OAuth server, anonymously.
// An answer that isn't one means none.
func discoverOAuth(ctx context.Context, cfg *rest.Config) (*oauthMetadata, error) {
	client, err := rest.HTTPClientFor(rest.AnonymousClientConfig(cfg))
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	host := cfg.Host
	if !strings.Contains(host, "://") {
		host = "https://" + host
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(host, "/")+"/.well-known/oauth-authorization-server", nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, nil
	}
	var meta oauthMetadata
	if json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 64<<10)).Decode(&meta) != nil ||
		!httpsURL(meta.AuthorizationEndpoint) || !httpsURL(meta.TokenEndpoint) {
		return nil, nil
	}
	return &meta, nil
}

func httpsURL(s string) bool {
	u, err := url.Parse(s)
	return err == nil && u.Scheme == "https" && u.Host != ""
}

// oauthClient reaches the OAuth server, which the cluster's router serves:
// with the certificates the system trusts, and the kubeconfig's CA besides
// (a cluster's own install signs its router's with it).
func oauthClient(cfg *rest.Config) (*http.Client, error) {
	tlsCfg := &tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: cfg.Insecure} //nolint:gosec // as the kubeconfig says
	ca := cfg.CAData
	if len(ca) == 0 && cfg.CAFile != "" {
		b, err := os.ReadFile(cfg.CAFile)
		if err != nil {
			return nil, err
		}
		ca = b
	}
	if len(ca) > 0 {
		pool, err := x509.SystemCertPool()
		if err != nil {
			pool = x509.NewCertPool()
		}
		pool.AppendCertsFromPEM(ca)
		tlsCfg.RootCAs = pool
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.TLSClientConfig = tlsCfg
	if cfg.Proxy != nil {
		transport.Proxy = cfg.Proxy
	}
	return &http.Client{Transport: transport, Timeout: 30 * time.Second}, nil
}

// webLogin signs in to cluster through the browser, with OpenShift's OAuth
// server, and keeps the token it hands out as the kubeconfig user's.
func (k *KubeconfigClusters) webLogin(ctx context.Context, cluster, userName string) error {
	api, err := k.Client(ctx, cluster)
	if err != nil {
		return err
	}
	c := api.(*Cluster)
	meta := c.openShiftOAuth(ctx)
	if meta == nil {
		return domain.Invalid("cluster %s: kubeconfig user %q has no credential plugin, and the cluster has no OpenShift OAuth server to sign in through, so there is no login to renew: sign in from a terminal", cluster, userName)
	}
	client, err := oauthClient(c.config)
	if err != nil {
		return domain.Unauthorized("signing in to cluster %s through the browser failed: %v", cluster, err)
	}
	token, err := browserLogin(ctx, meta, client, cluster, k.openBrowser)
	if err != nil {
		if ctx.Err() == context.DeadlineExceeded {
			err = fmt.Errorf("not signed in within %s", loginTimeout)
		}
		return domain.Unauthorized("signing in to cluster %s through the browser failed: %v", cluster, err)
	}
	if err := k.saveToken(userName, token); err != nil {
		return fmt.Errorf("cluster %s: signed in, but keeping the token in the kubeconfig failed: %w", cluster, err)
	}
	return nil
}

// browserLogin is OAuth's authorization code flow with PKCE, as `oc login
// --web` runs it: the browser signs in at the authorization endpoint and comes
// back to a listener on 127.0.0.1, whose code is traded for a token.
func browserLogin(ctx context.Context, meta *oauthMetadata, client *http.Client, cluster string, open func(string) error) (string, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	conf := &oauth2.Config{
		ClientID:    openShiftCLIClient,
		Endpoint:    oauth2.Endpoint{AuthURL: meta.AuthorizationEndpoint, TokenURL: meta.TokenEndpoint, AuthStyle: oauth2.AuthStyleInParams},
		RedirectURL: fmt.Sprintf("http://127.0.0.1:%d/callback", ln.Addr().(*net.TCPAddr).Port),
		// What `oc login` asks for: to act as the user in full.
		Scopes: []string{"user:full"},
	}
	verifier, state := oauth2.GenerateVerifier(), rand.Text()
	type result struct {
		token string
		err   error
	}
	done := make(chan result, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /callback", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("state") != state {
			// Not the sign-in this listens for: it goes on waiting.
			http.Error(w, "unknown sign-in", http.StatusBadRequest)
			return
		}
		var res result
		switch {
		case q.Get("error") != "":
			res.err = fmt.Errorf("%s %s", q.Get("error"), q.Get("error_description"))
		case q.Get("code") == "":
			res.err = errors.New("the OAuth server sent no code")
		default:
			// OpenShift's OAuth server (osin) takes a client's credentials
			// from the form only when client_secret is there, empty as a
			// public client's is; x/oauth2 leaves an empty one out.
			tok, err := conf.Exchange(context.WithValue(ctx, oauth2.HTTPClient, client), q.Get("code"),
				oauth2.VerifierOption(verifier), oauth2.SetAuthURLParam("client_secret", ""))
			if err != nil {
				res.err = err
			} else {
				res.token = tok.AccessToken
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		if res.err != nil {
			w.WriteHeader(http.StatusUnauthorized)
			fmt.Fprintf(w, callbackPage, "Sign-in failed", html.EscapeString(res.err.Error()))
		} else {
			fmt.Fprintf(w, callbackPage, "Signed in", "You are signed in to "+html.EscapeString(cluster)+". You can close this tab and go back to Kubernetic.")
		}
		select {
		case done <- res:
		default:
		}
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(ln) //nolint:errcheck // closed below
	defer srv.Close()

	if err := open(conf.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier))); err != nil {
		return "", err
	}
	select {
	case res := <-done:
		return res.token, res.err
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

const callbackPage = `<!doctype html><meta charset="utf-8"><title>Kubernetic</title>
<body style="font-family: system-ui, sans-serif; display: grid; place-items: center; height: 90vh; margin: 0">
<div style="text-align: center"><h1 style="font-weight: 600">%s</h1><p>%s</p></div>`

// saveToken writes token as kubeconfig user name's, in the file it was read
// from, and reaches every cluster it signs in to anew.
func (k *KubeconfigClusters) saveToken(name, token string) error {
	k.mu.Lock()
	user := k.raw.AuthInfos[name]
	k.mu.Unlock()
	if user == nil || user.LocationOfOrigin == "" {
		return fmt.Errorf("no kubeconfig file holds user %q", name)
	}
	file := user.LocationOfOrigin
	unlock, err := lockKubeconfig(file)
	if err != nil {
		return err
	}
	defer unlock()
	// The file as it is, not as it was merged: only the token changes.
	cfg, err := clientcmd.LoadFromFile(file)
	if err != nil {
		return err
	}
	u, ok := cfg.AuthInfos[name]
	if !ok {
		return fmt.Errorf("%s no longer has user %q", file, name)
	}
	u.Token = token
	if err := clientcmd.WriteToFile(*cfg, file); err != nil {
		return err
	}

	k.mu.Lock()
	defer k.mu.Unlock()
	if cur := k.raw.AuthInfos[name]; cur != nil {
		renewed := cur.DeepCopy()
		renewed.Token = token
		k.raw.AuthInfos[name] = renewed
	}
	for cluster, c := range k.clients {
		if kctx, ok := k.raw.Contexts[k.contextOf(cluster)]; !ok || kctx.AuthInfo == name {
			delete(k.clients, cluster)
			c.retire()
		}
	}
	slog.Info("signed in: token renewed", "user", name, "file", file)
	return nil
}

// lockKubeconfig holds file as kubectl and oc do while they write it: by a
// file beside it of the same name and .lock.
func lockKubeconfig(file string) (func(), error) {
	lock := file + ".lock"
	for range 50 {
		f, err := os.OpenFile(lock, os.O_CREATE|os.O_EXCL, 0o600)
		if err == nil {
			f.Close()
			return func() { os.Remove(lock) }, nil
		}
		if !os.IsExist(err) {
			return nil, err
		}
		time.Sleep(100 * time.Millisecond)
	}
	return nil, fmt.Errorf("%s is locked by another writer", file)
}
