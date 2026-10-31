// Package aggregated serves GitHub's repositories and open pull requests as
// a Kubernetes API, `github.portal.kubernetic.com/v1alpha1`, behind the
// cluster's API server (an APIService): an aggregated API server.
//
// Nothing is stored. A list or get answers with what GitHub last held (the
// catalog reads it again every cache.ttl, while someone is asking), so there
// is nothing to create, change, delete or watch.
//
// Requests come from the Kubernetes API server only, which proves itself with
// its front-proxy client certificate and names the user in headers. That
// user must be allowed the verb on the resource in the namespace: a
// SubjectAccessReview, every request.
package aggregated

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"strings"

	"k8s.io/apimachinery/pkg/labels"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

const (
	Group        = "github.portal.kubernetic.com"
	Version      = "v1alpha1"
	GroupVersion = Group + "/" + Version
)

// Caller is who a request is for.
type Caller interface {
	// Caller verifies that r comes from the Kubernetes API server and returns
	// the user it forwards the request for.
	Caller(r *http.Request) (domain.ForwardedUser, error)
}

// Server is the API. Its handler is Handler.
type Server struct {
	catalog *app.GitHubCatalog
	caller  Caller
	access  app.AccessReviewer
}

func New(catalog *app.GitHubCatalog, caller Caller, access app.AccessReviewer) *Server {
	return &Server{catalog: catalog, caller: caller, access: access}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	// Probes: the kubelet's carry no certificate, and say nothing.
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	// Ready once GitHub has been read: until then the APIService is unavailable, not empty.
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, _ *http.Request) {
		if !s.catalog.Ready() {
			http.Error(w, "GitHub has not been read yet", http.StatusServiceUnavailable)
			return
		}
		_, _ = w.Write([]byte("ok"))
	})
	base := "/apis/" + GroupVersion
	mux.HandleFunc("GET /apis/"+Group, s.authenticated(s.group))
	mux.HandleFunc("GET "+base, s.authenticated(s.resources))
	mux.HandleFunc(base+"/{resource}", s.authenticated(s.objects))
	mux.HandleFunc(base+"/namespaces/{namespace}/{resource}", s.authenticated(s.objects))
	mux.HandleFunc(base+"/namespaces/{namespace}/{resource}/{name}", s.authenticated(s.objects))
	// Everything else, aggregated discovery (/apis) and OpenAPI among it: the
	// API server falls back to the discovery documents above.
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, domain.NotFound("the server could not find the requested resource"))
	})
	return mux
}

type handler func(w http.ResponseWriter, r *http.Request, user domain.ForwardedUser)

func (s *Server) authenticated(next handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, err := s.caller.Caller(r)
		if err != nil {
			writeError(w, err)
			return
		}
		next(w, r, user)
	}
}

// ---------------------------------------------------------------- discovery

func (s *Server) group(w http.ResponseWriter, _ *http.Request, _ domain.ForwardedUser) {
	gv := map[string]string{"groupVersion": GroupVersion, "version": Version}
	writeJSON(w, http.StatusOK, map[string]any{
		"kind": "APIGroup", "apiVersion": "v1", "name": Group,
		"versions": []any{gv}, "preferredVersion": gv,
	})
}

func (s *Server) resources(w http.ResponseWriter, _ *http.Request, _ domain.ForwardedUser) {
	var out []any
	for _, k := range kinds {
		out = append(out, map[string]any{
			"name": k.resource, "singularName": k.singular, "kind": k.kind, "namespaced": true,
			"verbs": []string{"get", "list"}, "categories": []string{"github"}, "shortNames": k.shortNames,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"kind": "APIResourceList", "apiVersion": "v1", "groupVersion": GroupVersion, "resources": out})
}

// ---------------------------------------------------------------- objects

func (s *Server) objects(w http.ResponseWriter, r *http.Request, user domain.ForwardedUser) {
	k, found := kindOf(r.PathValue("resource"))
	if !found {
		writeError(w, domain.NotFound("the server could not find the requested resource"))
		return
	}
	namespace, name := r.PathValue("namespace"), r.PathValue("name")
	q := r.URL.Query()
	watch := q.Get("watch") == "true" || q.Get("watch") == "1"
	verb := "list"
	switch {
	case r.Method != http.MethodGet:
		writeError(w, domain.MethodNotAllowed("%s are read from GitHub: they can't be created, changed or deleted here", k.resource))
		return
	case watch:
		verb = "watch"
	case name != "":
		verb = "get"
	}
	ref := domain.ObjectRef{TypeRef: domain.TypeRef{Group: Group, Version: Version, Resource: k.resource}, Namespace: namespace, Name: name}
	allowed, err := s.access.Allowed(r.Context(), user, verb, ref)
	if err != nil {
		slog.Error("access review failed", "user", user.Username, "error", err)
		writeError(w, domain.Unavailable("could not check access: %s", err))
		return
	}
	if !allowed {
		in := "at the cluster scope"
		if namespace != "" {
			in = `in the namespace "` + namespace + `"`
		}
		writeError(w, domain.Forbidden(`%s.%s is forbidden: User %q cannot %s resource %q in API group %q %s`, k.resource, Group, user.Username, verb, k.resource, Group, in))
		return
	}
	if watch {
		writeError(w, domain.MethodNotAllowed("%s are read from GitHub when asked for: they can't be watched", k.resource))
		return
	}

	items, version, err := s.list(r.Context(), k, namespace)
	if err != nil {
		writeError(w, err)
		return
	}
	table := wantsTable(r)
	whole := q.Get("includeObject") == "Object"
	if name != "" {
		i := slices.IndexFunc(items, func(o object) bool { return o.Metadata.Name == name })
		if i < 0 {
			writeError(w, domain.NotFound("%s.%s %q not found", k.resource, Group, name))
			return
		}
		if table {
			writeJSON(w, http.StatusOK, k.table(items[i:i+1], version, whole))
			return
		}
		writeJSON(w, http.StatusOK, items[i])
		return
	}

	selector, err := labels.Parse(q.Get("labelSelector"))
	if err != nil {
		writeError(w, domain.BadRequest("labelSelector: %s", err))
		return
	}
	if fs := q.Get("fieldSelector"); fs != "" {
		writeError(w, domain.BadRequest("fieldSelector %q: %s can't be selected by field", fs, k.resource))
		return
	}
	items = slices.DeleteFunc(items, func(o object) bool { return !selector.Matches(labels.Set(o.Metadata.Labels)) })
	if table {
		writeJSON(w, http.StatusOK, k.table(items, version, whole))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"kind": k.kind + "List", "apiVersion": GroupVersion,
		"metadata": map[string]any{"resourceVersion": version},
		"items":    items,
	})
}

// list is every object of k in namespace (all served ones when empty), by
// namespace and name, and a resourceVersion: when GitHub was last read.
func (s *Server) list(ctx context.Context, k kind, namespace string) ([]object, string, error) {
	snapshots, err := s.catalog.Snapshots(ctx, namespace)
	if err != nil {
		return nil, "", err
	}
	items := []object{}
	var readAt int64
	for ns, snapshot := range snapshots {
		items = append(items, k.objects(ns, snapshot)...)
		readAt = max(readAt, snapshot.ReadAt.UnixMilli())
	}
	sort.Slice(items, func(i, j int) bool {
		a, b := items[i].Metadata, items[j].Metadata
		if a.Namespace != b.Namespace {
			return a.Namespace < b.Namespace
		}
		return a.Name < b.Name
	})
	version := strconv.FormatInt(readAt, 10)
	for i := range items {
		items[i].Metadata.ResourceVersion = version
	}
	return items, version, nil
}

// ---------------------------------------------------------------- responses

func wantsTable(r *http.Request) bool {
	for _, accept := range strings.Split(r.Header.Get("Accept"), ",") {
		if strings.Contains(accept, "as=Table") && strings.Contains(accept, "g=meta.k8s.io") {
			return true
		}
		// The first type the client takes wins: kubectl lists Table first.
		if strings.TrimSpace(accept) != "" {
			return false
		}
	}
	return false
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// writeError answers with a Kubernetes Status, which kubectl and client-go print.
func writeError(w http.ResponseWriter, err error) {
	e := domain.AsError(err)
	if e.Status >= 500 {
		slog.Error("request failed", "status", e.Status, "error", e.Message)
	}
	writeJSON(w, e.Status, map[string]any{
		"kind": "Status", "apiVersion": "v1", "metadata": map[string]any{},
		"status": "Failure", "message": e.Message, "reason": e.Reason, "code": e.Status,
	})
}

// ---------------------------------------------------------------- the caller

// FrontProxy identifies the Kubernetes API server by its client certificate.
type FrontProxy struct {
	CAs          *x509.CertPool
	AllowedNames []string
	UserHeaders  []string
	GroupHeaders []string
	// ExtraPrefixes start the headers carrying the rest of the user's
	// identity, one header per key: `X-Remote-Extra-<key>`.
	ExtraPrefixes []string
}

// FrontProxyCaller authenticates with the front proxy current returns, asked
// for on every request so a rotated CA is picked up.
type FrontProxyCaller struct {
	Current func() FrontProxy
}

func (c FrontProxyCaller) Caller(r *http.Request) (domain.ForwardedUser, error) {
	fp := c.Current()
	if r.TLS == nil || len(r.TLS.PeerCertificates) == 0 {
		return domain.ForwardedUser{}, domain.Unauthorized("this API is reached through the Kubernetes API server, which presents a client certificate")
	}
	leaf := r.TLS.PeerCertificates[0]
	intermediates := x509.NewCertPool()
	for _, c := range r.TLS.PeerCertificates[1:] {
		intermediates.AddCert(c)
	}
	if _, err := leaf.Verify(x509.VerifyOptions{Roots: fp.CAs, Intermediates: intermediates, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth}}); err != nil {
		return domain.ForwardedUser{}, domain.Unauthorized("client certificate: %s", err)
	}
	if len(fp.AllowedNames) > 0 && !slices.Contains(fp.AllowedNames, leaf.Subject.CommonName) {
		return domain.ForwardedUser{}, domain.Unauthorized("client certificate: %q is not the Kubernetes API server's front proxy", leaf.Subject.CommonName)
	}
	var user domain.ForwardedUser
	for _, h := range fp.UserHeaders {
		if v := r.Header.Get(h); v != "" {
			user.Username = v
			break
		}
	}
	if user.Username == "" {
		return domain.ForwardedUser{}, domain.Unauthorized("the Kubernetes API server named no user")
	}
	for _, h := range fp.GroupHeaders {
		user.Groups = append(user.Groups, r.Header.Values(h)...)
	}
	for name, values := range r.Header {
		for _, prefix := range fp.ExtraPrefixes {
			if len(name) <= len(prefix) || !strings.EqualFold(name[:len(prefix)], prefix) {
				continue
			}
			// The key is percent-encoded where a header name couldn't hold
			// it (`iam.gke.io%2fuser-assertion`), and lowercase.
			key := strings.ToLower(name[len(prefix):])
			if unescaped, err := url.PathUnescape(key); err == nil {
				key = unescaped
			}
			if user.Extra == nil {
				user.Extra = map[string][]string{}
			}
			user.Extra[key] = append(user.Extra[key], values...)
		}
	}
	return user, nil
}
