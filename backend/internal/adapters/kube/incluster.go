package kube

import (
	"context"
	"encoding/base64"
	"net/http"
	"sync"

	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// AccessOIDC is the only Cluster.spec.access.mode served so far: the cluster
// trusts the IdP, and gets the user's token as is. Agent mode is designed in
// docs/design/access-model.md.
const AccessOIDC = "oidc"

// endpoints finds clusters when the IDP runs in the hub cluster: the hub is
// the API server the pod runs next to, every other cluster the server its
// `Cluster` on the hub names. The configs carry no credentials.
type endpoints struct {
	hub     string
	hubHost rest.Config
}

func newEndpoints(hub string, inCluster *rest.Config) endpoints {
	return endpoints{hub: hub, hubHost: *rest.AnonymousClientConfig(inCluster)}
}

// of is where cluster's API server is, read from its `Cluster` through hubAPI.
func (e endpoints) of(ctx context.Context, hubAPI app.ClusterAPI, cluster string) (*rest.Config, error) {
	if cluster == e.hub {
		return rest.CopyConfig(&e.hubHost), nil
	}
	obj, err := hubAPI.Get(ctx, domain.ObjectRef{
		TypeRef: domain.TypeRef{Cluster: e.hub, Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: "clusters"},
		Name:    cluster,
	})
	if domain.StatusOf(err) == 404 {
		return nil, domain.NotFound("no Cluster named %s on the hub", cluster)
	}
	if err != nil {
		return nil, err
	}
	if mode, _ := obj.Lookup("spec", "access", "mode").(string); mode != "" && mode != AccessOIDC {
		return nil, domain.Unavailable("cluster %s is unreachable: its access mode %q is not supported yet, only %q", cluster, mode, AccessOIDC)
	}
	server, _ := obj.Lookup("spec", "server").(string)
	if server == "" {
		return nil, domain.Unavailable("cluster %s is unreachable: its Cluster has no spec.server", cluster)
	}
	cfg := &rest.Config{Host: server}
	// Base64 PEM, as a kubeconfig's certificate-authority-data. Without one,
	// the system's roots.
	if ca, _ := obj.Lookup("spec", "caData").(string); ca != "" {
		pem, err := base64.StdEncoding.DecodeString(ca)
		if err != nil {
			return nil, domain.Unavailable("cluster %s is unreachable: its spec.caData is not base64: %v", cluster, err)
		}
		cfg.CAData = pem
	}
	return cfg, nil
}

// OIDCClusters reaches clusters as the caller in ctx (oidc mode): each
// request carries the token the user's IdP issued, which the cluster verifies
// itself. The IDP holds no credentials of its own for them.
type OIDCClusters struct {
	endpoints
	limits Limits

	mu sync.Mutex
	// clients are each caller's, by caller ID, then cluster.
	clients map[string]map[string]*Cluster
}

var _ app.Clusters = (*OIDCClusters)(nil)

// NewOIDCClusters reaches the hub at inCluster's API server, without its credentials.
func NewOIDCClusters(hub string, inCluster *rest.Config, limits Limits) *OIDCClusters {
	return &OIDCClusters{endpoints: newEndpoints(hub, inCluster), limits: limits, clients: map[string]map[string]*Cluster{}}
}

func (o *OIDCClusters) Hub() string { return o.hub }

func (o *OIDCClusters) Client(ctx context.Context, cluster string) (app.ClusterAPI, error) {
	caller, ok := app.CallerFrom(ctx)
	if !ok {
		return nil, domain.Unauthenticated("not signed in")
	}
	o.mu.Lock()
	c, ok := o.clients[caller.ID][cluster]
	o.mu.Unlock()
	if ok {
		return c, nil
	}
	var hubAPI app.ClusterAPI
	if cluster != o.hub {
		var err error
		if hubAPI, err = o.Client(ctx, o.hub); err != nil {
			return nil, err
		}
	}
	cfg, err := o.of(ctx, hubAPI, cluster)
	if err != nil {
		return nil, err
	}
	cfg.WrapTransport = bearerFrom(caller.Credential)
	c, err = NewCluster(cluster, cfg, o.limits)
	if err != nil {
		return nil, domain.Unavailable("cluster %s is unreachable: %v", cluster, err)
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.clients[caller.ID] == nil {
		o.clients[caller.ID] = map[string]*Cluster{}
	}
	o.clients[caller.ID][cluster] = c
	return c, nil
}

// Forget drops the clients kept for caller id, once their session ends.
func (o *OIDCClusters) Forget(id string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	delete(o.clients, id)
}

// bearerFrom sends each request with cred's current token.
func bearerFrom(cred app.Credential) func(http.RoundTripper) http.RoundTripper {
	return func(next http.RoundTripper) http.RoundTripper {
		return roundTripper(func(r *http.Request) (*http.Response, error) {
			tok, err := cred.BearerToken(r.Context())
			if err != nil {
				return nil, domain.Unauthenticated("your sign-in is no longer valid (%v): sign in again", err)
			}
			r = r.Clone(r.Context())
			r.Header.Set("Authorization", "Bearer "+tok)
			return next.RoundTrip(r)
		})
	}
}

type roundTripper func(*http.Request) (*http.Response, error)

func (f roundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// ServiceAccountClusters is the IDP's own identity, for its controllers: its
// ServiceAccount on the hub, limited by RBAC to portal.kubernetic.com resources
// there, and no credentials at all for other clusters, which it can only ask
// what they tell anyone (their version). Never for user requests.
type ServiceAccountClusters struct {
	endpoints
	limits Limits

	once   sync.Once
	hubAPI *Cluster
	hubErr error
	hubCfg *rest.Config
}

var _ app.Clusters = (*ServiceAccountClusters)(nil)

func NewServiceAccountClusters(hub string, inCluster *rest.Config, limits Limits) *ServiceAccountClusters {
	return &ServiceAccountClusters{endpoints: newEndpoints(hub, inCluster), limits: limits, hubCfg: inCluster}
}

func (s *ServiceAccountClusters) Hub() string { return s.hub }

func (s *ServiceAccountClusters) Client(ctx context.Context, cluster string) (app.ClusterAPI, error) {
	s.once.Do(func() { s.hubAPI, s.hubErr = NewCluster(s.hub, s.hubCfg, s.limits) })
	if s.hubErr != nil {
		return nil, domain.Unavailable("hub %s is unreachable: %v", s.hub, s.hubErr)
	}
	if cluster == s.hub {
		return s.hubAPI, nil
	}
	cfg, err := s.of(ctx, s.hubAPI, cluster)
	if err != nil {
		return nil, err
	}
	c, err := NewCluster(cluster, cfg, s.limits)
	if err != nil {
		return nil, domain.Unavailable("cluster %s is unreachable: %v", cluster, err)
	}
	return c, nil
}
