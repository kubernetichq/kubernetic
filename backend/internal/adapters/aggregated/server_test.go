package aggregated

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

type fakeGitHub struct{}

func (fakeGitHub) Organization(_ context.Context, owner string) (domain.GitHubSnapshot, error) {
	at := time.Date(2026, 9, 1, 10, 0, 0, 0, time.UTC)
	return domain.GitHubSnapshot{
		Repositories: []domain.GitHubRepository{
			{ID: "R_1", Owner: owner, Name: "Storefront_Web", Visibility: "PRIVATE", URL: "https://github.com/acme/Storefront_Web", CreatedAt: at, OpenPullRequests: 1},
			{ID: "R_2", Owner: owner, Name: "payments", Visibility: "PUBLIC", CreatedAt: at},
			{ID: "R_3", Owner: owner, Name: "legacy", Visibility: "PRIVATE", Archived: true, CreatedAt: at},
		},
		PullRequests: []domain.GitHubPullRequest{
			{ID: "PR_1", Owner: owner, Repository: "Storefront_Web", Number: 12, Title: "Fix checkout", Author: "morgan", Assignees: []string{"alex"}, Reviewers: []string{"sam", "alex"}, ReviewDecision: "REVIEW_REQUIRED", CreatedAt: at},
			{ID: "PR_2", Owner: owner, Repository: "payments", Number: 7, Title: "Retry writes", Author: "sam", CreatedAt: at},
		},
	}, nil
}

// header names the user, as a caller already verified to be the API server.
type headerCaller struct{}

func (headerCaller) Caller(r *http.Request) (domain.ForwardedUser, error) {
	if u := r.Header.Get("X-Remote-User"); u != "" {
		return domain.ForwardedUser{User: domain.User{Username: u}}, nil
	}
	return domain.ForwardedUser{}, domain.Unauthorized("no user")
}

// namespaceAccess allows alex get and list in the github namespace only.
type namespaceAccess struct{ asked []string }

func (a *namespaceAccess) Allowed(_ context.Context, user domain.ForwardedUser, verb string, ref domain.ObjectRef) (bool, error) {
	a.asked = append(a.asked, user.Username+" "+verb+" "+ref.Resource+" in "+ref.Namespace)
	return user.Username == "alex" && ref.Namespace == "github" && ref.Group == Group, nil
}

func newTestServer() (http.Handler, *namespaceAccess) {
	access := &namespaceAccess{}
	catalog := app.NewGitHubCatalog(fakeGitHub{}, []app.GitHubOrganization{{Owner: "acme", Namespace: "github"}}, app.GitHubCache{TTL: time.Minute, IdleAfter: 5 * time.Minute, MaxAge: 24 * time.Hour})
	catalog.Refresh(context.Background())
	return New(catalog, headerCaller{}, access).Handler(), access
}

func do(t *testing.T, h http.Handler, method, path, user string, headers ...string) (int, map[string]any) {
	t.Helper()
	r := httptest.NewRequest(method, path, nil)
	if user != "" {
		r.Header.Set("X-Remote-User", user)
	}
	for i := 0; i+1 < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("%s %s: body %q is not JSON: %v", method, path, w.Body.String(), err)
	}
	return w.Code, body
}

const base = "/apis/github.portal.kubernetic.com/v1alpha1"

func TestListAndGet(t *testing.T) {
	h, _ := newTestServer()

	status, list := do(t, h, "GET", base+"/namespaces/github/pullrequests", "alex")
	if status != 200 || list["kind"] != "PullRequestList" {
		t.Fatalf("list: %d %v", status, list)
	}
	items := list["items"].([]any)
	if len(items) != 2 {
		t.Fatalf("items = %d, want 2", len(items))
	}
	// By name: payments-7, then storefront-web-12 (a repository's capitals and underscores aren't a name's).
	pr := items[1].(map[string]any)
	meta, spec := pr["metadata"].(map[string]any), pr["spec"].(map[string]any)
	if meta["name"] != "storefront-web-12" || meta["namespace"] != "github" || meta["creationTimestamp"] != "2026-09-01T10:00:00Z" {
		t.Fatalf("metadata = %v", meta)
	}
	if spec["title"] != "Fix checkout" || spec["state"] != "open" || spec["reviewDecision"] != "reviewRequired" {
		t.Fatalf("spec = %v", spec)
	}
	if reviewers := spec["reviewers"].([]any); len(reviewers) != 2 || reviewers[1].(map[string]any)["login"] != "alex" {
		t.Fatalf("reviewers = %v, want objects with a login", spec["reviewers"])
	}

	status, got := do(t, h, "GET", base+"/namespaces/github/repositories/storefront-web", "alex")
	if status != 200 || got["kind"] != "Repository" || got["spec"].(map[string]any)["fullName"] != "acme/Storefront_Web" {
		t.Fatalf("get: %d %v", status, got)
	}
	// Archived repositories are served too, and say so: what to show is the reader's choice.
	if status, got := do(t, h, "GET", base+"/namespaces/github/repositories/legacy", "alex"); status != 200 || got["spec"].(map[string]any)["archived"] != true {
		t.Fatalf("get an archived repository: %d %v", status, got)
	}
	if status, body := do(t, h, "GET", base+"/namespaces/github/repositories/nope", "alex"); status != 404 || body["reason"] != "NotFound" {
		t.Fatalf("get a repository GitHub doesn't have: %d %v", status, body)
	}

	status, list = do(t, h, "GET", base+"/namespaces/github/pullrequests?labelSelector="+RepositoryLabel+"%3Dpayments", "alex")
	if items := list["items"].([]any); status != 200 || len(items) != 1 || items[0].(map[string]any)["metadata"].(map[string]any)["name"] != "payments-7" {
		t.Fatalf("by repository label: %d %v", status, list)
	}
}

func TestRBACAnswersEveryRequest(t *testing.T) {
	h, access := newTestServer()
	for _, tc := range []struct {
		name, path, user string
		want             int
	}{
		{"allowed in the namespace", base + "/namespaces/github/pullrequests", "alex", 200},
		{"another user", base + "/namespaces/github/pullrequests", "sam", 403},
		{"every namespace needs cluster-wide list", base + "/pullrequests", "alex", 403},
		{"another namespace", base + "/namespaces/other/pullrequests", "alex", 403},
		{"no user", base + "/namespaces/github/pullrequests", "", 401},
	} {
		status, body := do(t, h, "GET", tc.path, tc.user)
		if status != tc.want {
			t.Errorf("%s: %d %v, want %d", tc.name, status, body, tc.want)
		}
		if status != 200 && body["kind"] != "Status" {
			t.Errorf("%s: errors are a Kubernetes Status, got %v", tc.name, body)
		}
	}
	if len(access.asked) != 4 {
		t.Errorf("access reviews = %v, want one for each request that named a user", access.asked)
	}
}

func TestNothingToWriteOrWatch(t *testing.T) {
	h, _ := newTestServer()
	if status, body := do(t, h, "DELETE", base+"/namespaces/github/repositories/payments", "alex"); status != 405 {
		t.Errorf("delete: %d %v, want 405", status, body)
	}
	if status, body := do(t, h, "GET", base+"/namespaces/github/pullrequests?watch=true", "alex"); status != 405 {
		t.Errorf("watch: %d %v, want 405", status, body)
	}
	// Whoever may not watch learns that first, not what the API can do.
	if status, _ := do(t, h, "GET", base+"/namespaces/github/pullrequests?watch=true", "sam"); status != 403 {
		t.Errorf("watch, not allowed: %d, want 403", status)
	}
}

func TestDiscoveryAndTable(t *testing.T) {
	h, _ := newTestServer()
	status, body := do(t, h, "GET", base, "system:anonymous")
	if status != 200 || body["kind"] != "APIResourceList" || len(body["resources"].([]any)) != 2 {
		t.Fatalf("discovery: %d %v", status, body)
	}
	// Aggregated discovery isn't served: the API server falls back to the above.
	if status, _ := do(t, h, "GET", "/apis", "system:anonymous"); status != 404 {
		t.Errorf("/apis: %d, want 404", status)
	}

	status, table := do(t, h, "GET", base+"/namespaces/github/pullrequests", "alex", "Accept", "application/json;as=Table;v=v1;g=meta.k8s.io,application/json")
	if status != 200 || table["kind"] != "Table" {
		t.Fatalf("table: %d %v", status, table)
	}
	rows := table["rows"].([]any)
	if cells := rows[0].(map[string]any)["cells"].([]any); len(rows) != 2 || len(cells) != len(table["columnDefinitions"].([]any)) || cells[1] != "Retry writes" {
		t.Fatalf("rows = %v", rows)
	}
	// Rows carry their object's metadata, or the object whole when asked (as the portal's lists do).
	if obj := rows[0].(map[string]any)["object"].(map[string]any); obj["kind"] != "PartialObjectMetadata" || obj["spec"] != nil {
		t.Fatalf("row object = %v", obj)
	}
	_, table = do(t, h, "GET", base+"/namespaces/github/pullrequests?includeObject=Object", "alex", "Accept", "application/json;as=Table;v=v1;g=meta.k8s.io,application/json")
	if obj := table["rows"].([]any)[0].(map[string]any)["object"].(map[string]any); obj["kind"] != "PullRequest" || obj["spec"].(map[string]any)["title"] != "Retry writes" {
		t.Fatalf("whole row object = %v", obj)
	}
}

// ---------------------------------------------------------------- the front proxy

type authority struct {
	cert *x509.Certificate
	key  *ecdsa.PrivateKey
}

func newAuthority(t *testing.T) authority {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "front-proxy-ca"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	cert, _ := x509.ParseCertificate(der)
	return authority{cert: cert, key: key}
}

func (a authority) client(t *testing.T, commonName string) *x509.Certificate {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(2), Subject: pkix.Name{CommonName: commonName}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, a.cert, &key.PublicKey, a.key)
	if err != nil {
		t.Fatal(err)
	}
	cert, _ := x509.ParseCertificate(der)
	return cert
}

func TestFrontProxyCaller(t *testing.T) {
	ca, other := newAuthority(t), newAuthority(t)
	pool := x509.NewCertPool()
	pool.AddCert(ca.cert)
	caller := FrontProxyCaller{Current: func() FrontProxy {
		return FrontProxy{CAs: pool, AllowedNames: []string{"aggregator"}, UserHeaders: []string{"X-Remote-User"}, GroupHeaders: []string{"X-Remote-Group"}, ExtraPrefixes: []string{"X-Remote-Extra-"}}
	}}
	request := func(cert *x509.Certificate) *http.Request {
		r := httptest.NewRequest("GET", base+"/pullrequests", nil)
		r.Header.Set("X-Remote-User", "alex")
		r.Header.Add("X-Remote-Group", "developers")
		r.Header.Add("X-Remote-Group", "system:authenticated")
		// As GKE names a Google user: what its IAM authorizer knows them by.
		r.Header.Set("X-Remote-Extra-User-Assertion.cloud.google.com", "assertion")
		r.Header.Set("X-Remote-Extra-Iam.gke.io%2fuser-Assertion", "gke")
		if cert != nil {
			r.TLS = &tls.ConnectionState{PeerCertificates: []*x509.Certificate{cert}}
		}
		return r
	}

	user, err := caller.Caller(request(ca.client(t, "aggregator")))
	if err != nil || user.Username != "alex" || len(user.Groups) != 2 {
		t.Fatalf("the API server's front proxy: %v, %v", user, err)
	}
	// The access review needs the whole identity, or an authorizer that goes by the extra denies the user.
	if len(user.Extra) != 2 || user.Extra["user-assertion.cloud.google.com"][0] != "assertion" || user.Extra["iam.gke.io/user-assertion"][0] != "gke" {
		t.Fatalf("extra = %v, want both keys, unescaped and lowercase", user.Extra)
	}
	// Anyone else who reaches the pod and names a user in the headers is refused.
	for name, cert := range map[string]*x509.Certificate{
		"no certificate":            nil,
		"another authority's":       other.client(t, "aggregator"),
		"another name, same issuer": ca.client(t, "kubelet"),
	} {
		if _, err := caller.Caller(request(cert)); domain.StatusOf(err) != 401 {
			t.Errorf("%s: %v, want 401", name, err)
		}
	}
}
