package kube

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"k8s.io/client-go/tools/clientcmd"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// fakeOpenShift is an API server that takes one token, and the OAuth server
// that hands it out, as OpenShift's are: discovery at the API server, then the
// authorization code flow with PKCE for openshift-cli-client.
func fakeOpenShift(t *testing.T, oauth bool) *httptest.Server {
	t.Helper()
	var mu sync.Mutex
	var challenge string
	srv := httptest.NewUnstartedServer(nil)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/oauth-authorization-server", func(w http.ResponseWriter, r *http.Request) {
		if !oauth || r.Header.Get("Authorization") != "" {
			http.NotFound(w, r)
			return
		}
		json.NewEncoder(w).Encode(map[string]string{
			"issuer":                 srv.URL,
			"authorization_endpoint": srv.URL + "/oauth/authorize",
			"token_endpoint":         srv.URL + "/oauth/token",
		})
	})
	mux.HandleFunc("POST /apis/authentication.k8s.io/v1/selfsubjectreviews", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Header.Get("Authorization") != "Bearer sha256~new" {
			w.WriteHeader(http.StatusUnauthorized)
			fmt.Fprint(w, `{"kind":"Status","apiVersion":"v1","status":"Failure","message":"Unauthorized","reason":"Unauthorized","code":401}`)
			return
		}
		fmt.Fprint(w, `{"kind":"SelfSubjectReview","apiVersion":"authentication.k8s.io/v1","status":{"userInfo":{"username":"alice"}}}`)
	})
	mux.HandleFunc("GET /oauth/authorize", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		redirect, err := url.Parse(q.Get("redirect_uri"))
		if q.Get("client_id") != "openshift-cli-client" || q.Get("response_type") != "code" || q.Get("code_challenge_method") != "S256" ||
			q.Get("scope") != "user:full" ||
			err != nil || redirect.Hostname() != "127.0.0.1" || redirect.Path != "/callback" {
			http.Error(w, "bad authorize request: "+r.URL.RawQuery, http.StatusBadRequest)
			return
		}
		mu.Lock()
		challenge = q.Get("code_challenge")
		mu.Unlock()
		back := redirect.Query()
		back.Set("code", "the-code")
		back.Set("state", q.Get("state"))
		redirect.RawQuery = back.Encode()
		http.Redirect(w, r, redirect.String(), http.StatusFound)
	})
	mux.HandleFunc("POST /oauth/token", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		// As osin does: a client's credentials come from the form only
		// when client_secret is in it, empty or not; else from Basic auth.
		if _, ok := r.PostForm["client_secret"]; !ok {
			if _, _, basic := r.BasicAuth(); !basic {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusBadRequest)
				fmt.Fprint(w, `{"error":"invalid_request","error_description":"The request is missing a required parameter"}`)
				return
			}
		}
		sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
		mu.Lock()
		ok := base64.RawURLEncoding.EncodeToString(sum[:]) == challenge
		mu.Unlock()
		if !ok || r.PostForm.Get("code") != "the-code" || r.PostForm.Get("client_id") != "openshift-cli-client" {
			http.Error(w, `{"error":"invalid_grant"}`, http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"access_token":"sha256~new","token_type":"Bearer","expires_in":86400}`)
	})
	srv.Config.Handler = mux
	srv.StartTLS()
	t.Cleanup(srv.Close)
	return srv
}

// openShiftClusters is a kubeconfig as `oc login` writes it, with a token
// that has expired, and the browser following the sign-in page through.
func openShiftClusters(t *testing.T, srv *httptest.Server) (*KubeconfigClusters, string) {
	t.Helper()
	ca := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw})
	kubeconfig := fmt.Sprintf(`apiVersion: v1
kind: Config
current-context: default/api-ocp:6443/alice
clusters:
- name: api-ocp:6443
  cluster:
    server: %s
    certificate-authority-data: %s
contexts:
- name: default/api-ocp:6443/alice
  context: {cluster: api-ocp:6443, user: alice/api-ocp:6443, namespace: default}
users:
- name: alice/api-ocp:6443
  user:
    token: sha256~old
`, srv.URL, base64.StdEncoding.EncodeToString(ca))
	path := filepath.Join(t.TempDir(), "kubeconfig")
	if err := os.WriteFile(path, []byte(kubeconfig), 0o600); err != nil {
		t.Fatal(err)
	}
	k, err := NewKubeconfigContexts(path, nil, Limits{QPS: 10, Burst: 10}, nil)
	if err != nil {
		t.Fatal(err)
	}
	k.openBrowser = func(link string) error {
		go func() {
			// The redirect back to 127.0.0.1 is plain http, which the
			// test server's client follows too.
			resp, err := srv.Client().Get(link)
			if err == nil {
				resp.Body.Close()
			}
		}()
		return nil
	}
	return k, path
}

func TestOpenShiftWebLogin(t *testing.T) {
	k, path := openShiftClusters(t, fakeOpenShift(t, true))
	const cluster = "default/api-ocp:6443/alice"
	c, err := k.Client(t.Context(), cluster)
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.WhoAmI(t.Context())
	if e := domain.AsError(err); e.Status != 401 || e.Reason != "LoginRequired" || e.Cluster != cluster {
		t.Fatalf("want 401 LoginRequired for %s, got %d %s %q: %s", cluster, e.Status, e.Reason, e.Cluster, e.Message)
	}

	if err := k.Login(context.Background(), cluster); err != nil {
		t.Fatal(err)
	}
	cfg, err := clientcmd.LoadFromFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := cfg.AuthInfos["alice/api-ocp:6443"].Token; got != "sha256~new" {
		t.Fatalf("want the new token in the kubeconfig, got %q", got)
	}
	if cfg.CurrentContext != cluster || len(cfg.Contexts) != 1 || len(cfg.AuthInfos) != 1 {
		t.Fatalf("want only the token changed, got %+v", cfg)
	}
	// Reached anew with it, without waiting for the kubeconfig to be read again.
	c, err = k.Client(t.Context(), cluster)
	if err != nil {
		t.Fatal(err)
	}
	if u, err := c.WhoAmI(t.Context()); err != nil || u.Username != "alice" {
		t.Fatalf("want alice signed in, got %+v, %v", u, err)
	}
	if changed, err := k.Reload(); err != nil || changed {
		t.Fatalf("want the kubeconfig read as written, got changed=%v, %v", changed, err)
	}
	if _, err := os.Stat(path + ".lock"); !os.IsNotExist(err) {
		t.Fatalf("want the lock gone, got %v", err)
	}
}

// A cluster that isn't OpenShift's answers 401 as it is: nothing renews a token.
func TestTokenWithoutOpenShiftIsUnauthorized(t *testing.T) {
	k, _ := openShiftClusters(t, fakeOpenShift(t, false))
	const cluster = "default/api-ocp:6443/alice"
	c, err := k.Client(t.Context(), cluster)
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.WhoAmI(t.Context())
	if e := domain.AsError(err); e.Status != 401 || e.Reason != "Unauthorized" {
		t.Fatalf("want 401 Unauthorized, got %d %s: %s", e.Status, e.Reason, e.Message)
	}
	err = k.Login(context.Background(), cluster)
	if e := domain.AsError(err); e.Status != 422 || !strings.Contains(e.Message, "no OpenShift OAuth server") {
		t.Fatalf("want 422, got %d: %s", e.Status, e.Message)
	}
}
