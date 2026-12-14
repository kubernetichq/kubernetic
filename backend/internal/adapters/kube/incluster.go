package kube

import (
	"context"
		"net/http"
	"sync"

	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// Remote reaches the clusters an installation registers beside the hub's
// own: `ee/`'s, which reads where each is from its `Cluster` and applies the
// free allowance or a license. The core has none, and reaches the hub alone.
type Remote interface {
	// Endpoint is where cluster's API server is, read from its `Cluster`
	// through hubAPI, without credentials; an error when the installation may
	// not reach it.
	Endpoint(ctx context.Context, hubAPI app.ClusterAPI, cluster string) (*rest.Config, error)
	// Admits is nil while cluster, reached before through Endpoint, may still
	// be: kept clients ask it on every use.
	Admits(ctx context.Context, cluster string) error
	// License is what the installation may reach, and how much of it is used.
	License(ctx context.Context) (domain.License, error)
}

// endpoints finds clusters when the IDP runs in the hub cluster: the hub is
// the API server the pod runs next to, every other cluster what remote finds.
// The configs carry no credentials.
type endpoints struct {
	hub     string
	hubHost rest.Config
	// remote reaches the other clusters; nil reaches none.
	remote Remote
}

func newEndpoints(hub string, inCluster *rest.Config, remote Remote) endpoints {
	return endpoints{hub: hub, hubHost: *rest.AnonymousClientConfig(inCluster), remote: remote}
}

// of is where cluster's API server is: the hub's own, else what remote finds
// through hubAPI.
func (e endpoints) of(ctx context.Context, hubAPI app.ClusterAPI, cluster string) (*rest.Config, error) {
	if cluster == e.hub {
		return rest.CopyConfig(&e.hubHost), nil
	}
	if e.remote == nil {
		return nil, domain.Unavailable("cluster %s is unreachable: this build of the portal reaches the hub's own cluster only", cluster)
	}
	return e.remote.Endpoint(ctx, hubAPI, cluster)
}

// admits is nil while a client kept for cluster may still be used.
func (e endpoints) admits(ctx context.Context, cluster string) error {
	if cluster == e.hub || e.remote == nil {
		return nil
	}
	return e.remote.Admits(ctx, cluster)
}

func (e endpoints) License(ctx context.Context) (domain.License, error) {
	if e.remote == nil {
		return domain.License{}, domain.NotFound("no license applies here: this build of the portal reaches the hub's own cluster only")
	}
	return e.remote.License(ctx)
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

var _ app.Licenses = (*OIDCClusters)(nil)

// NewOIDCClusters reaches the hub at inCluster's API server, without its
// credentials, and other clusters through remote (nil: none).
func NewOIDCClusters(hub string, inCluster *rest.Config, limits Limits, remote Remote) *OIDCClusters {
	return &OIDCClusters{endpoints: newEndpoints(hub, inCluster, remote), limits: limits, clients: map[string]map[string]*Cluster{}}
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
		if err := o.admits(ctx, cluster); err != nil {
			return nil, err
		}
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

// NewServiceAccountClusters reaches the hub as inCluster's ServiceAccount,
// and other clusters through remote (nil: none), anonymously.
func NewServiceAccountClusters(hub string, inCluster *rest.Config, limits Limits, remote Remote) *ServiceAccountClusters {
	return &ServiceAccountClusters{endpoints: newEndpoints(hub, inCluster, remote), limits: limits, hubCfg: inCluster}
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
