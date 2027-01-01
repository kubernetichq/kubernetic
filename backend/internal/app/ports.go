// Package app holds the IDP's use cases and the ports they need. Adapters
// implement the ports; nothing here knows about HTTP or client-go.
package app

import (
	"context"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// ClusterPhases learns the phase of every registered cluster after each pass
// of the cluster status controller, e.g. to publish them as metrics: all of
// them at once, so a cluster no longer registered drops out.
type ClusterPhases interface {
	SetClusterPhases(phases map[string]string)
}

// Clusters connects to the clusters of the fleet.
type Clusters interface {
	// Hub is the name of the cluster holding the IDP's own resources.
	Hub() string
	// Client is the Kubernetes API of cluster, acting as the caller in ctx. Fails
	// with a 503 domain error when the IDP has no route to the cluster.
	//
	// A ClusterAPI is one caller's: whatever it keeps between calls (client-go's
	// discovery and REST mapping) must never serve another caller, who may see
	// less. The IDP keeps no responses of its own: caching is the browser's,
	// per user, and Kubernetes RBAC answers every request.
	Client(ctx context.Context, cluster string) (ClusterAPI, error)
}

// Logins is implemented by Clusters whose callers sign in on this machine
// (kubeconfig mode): when a cluster answers LoginRequired, Login renews the
// caller's login to it, returning once they have signed in.
type Logins interface {
	Login(ctx context.Context, cluster string) error
}

// Licenses is implemented by Clusters that limit how many clusters the
// installation reaches (oidc mode, with ee/): License says the limit and how
// much of it is used.
type Licenses interface {
	License(ctx context.Context) (domain.License, error)
}

// Changes is implemented by Clusters whose credentials change as they run
// (kubeconfig mode): Changed fires once a cluster is reached anew, after the
// kubeconfig changed or a sign-in, so what probes clusters needn't wait.
type Changes interface {
	Changed() <-chan struct{}
}

// Contexts is implemented by Clusters that reach each cluster through the
// kubeconfig context of its name (kubeconfig mode): every context is a
// cluster that could be registered, reachable before a `Cluster` names it.
type Contexts interface {
	// Contexts are the kubeconfig's contexts, but the hub's, with their API servers.
	Contexts() []domain.ClusterCandidate
}

// DefaultCluster is implemented by Clusters whose hub is not a Kubernetes
// cluster (the IDP run locally, its objects in a store on this machine): it
// names the cluster to start from in the hub's place.
type DefaultCluster interface {
	// DefaultCluster is the cluster the UI opens first, and whose types stand
	// for the fleet's where a list spans clusters. Empty when there is none.
	DefaultCluster() string
}

// ClusterAPI is one cluster's Kubernetes API, acting as one caller. Every error
// is a *domain.Error carrying the status the cluster answered with.
type ClusterAPI interface {
	// WhoAmI asks the cluster who the caller is (SelfSubjectReview).
	WhoAmI(ctx context.Context) (domain.User, error)
	// CanI asks whether the caller may perform verb (SelfSubjectAccessReview).
	CanI(ctx context.Context, verb string, ref domain.ObjectRef, subresource string) (bool, error)
	Discovery(ctx context.Context) ([]domain.ResourceType, error)

	List(ctx context.Context, q domain.ListQuery) (domain.ObjectList, error)
	// Watch streams changes to what q (narrowed to name, if set) lists, from
	// resourceVersion, to fn until ctx ends or the API server closes the stream.
	// It returns nil when either happens, and the caller resumes from the last
	// version it saw; an error means the watch can't go on, 410 when
	// resourceVersion is too old to resume from.
	Watch(ctx context.Context, q domain.ListQuery, name, resourceVersion string, fn func(domain.WatchEvent)) error
	Get(ctx context.Context, ref domain.ObjectRef) (domain.Object, error)
	Create(ctx context.Context, obj domain.Object) (domain.Object, error)
	Update(ctx context.Context, obj domain.Object) (domain.Object, error)
	// Apply is a forced server-side apply as the IDP's field manager.
	Apply(ctx context.Context, obj domain.Object) (domain.Object, error)
	// Patch is a JSON merge patch.
	Patch(ctx context.Context, ref domain.ObjectRef, patch map[string]any) (domain.Object, error)
	Delete(ctx context.Context, ref domain.ObjectRef) error

	// Logs returns the last tail lines of a container, each prefixed with its
	// RFC 3339 timestamp; with previous, those of its run before it last
	// restarted (400 when there is none, or its log is gone).
	Logs(ctx context.Context, ref domain.ObjectRef, container string, previous bool, tail int) ([]string, error)
	// FollowLogs streams a container's log lines as it writes them, each
	// prefixed with its RFC 3339 timestamp, to fn: from since (zero: now), at
	// most tail lines back. It returns nil when the container stops writing or
	// ctx ends.
	FollowLogs(ctx context.Context, ref domain.ObjectRef, container string, since time.Time, tail int, fn func(line string)) error
	// Exec runs command in a container with a TTY until it exits, returning its exit status.
	Exec(ctx context.Context, ref domain.ObjectRef, container string, command []string, streams domain.ExecStreams) (int, error)
	// PortForward listens on address:local (0: any free port) and forwards
	// each connection to remote on the pod, until ctx ends (nil) or the
	// connection to the pod is lost. It calls ready with the port once it
	// listens, and connErr with each connection that fails, before it
	// returns; a port in use is a 409.
	PortForward(ctx context.Context, pod domain.ObjectRef, address string, local, remote int, ready func(local int), connErr func(error)) error

	// ProxyGet GETs path from a Service through the API server's service
	// proxy (`services/proxy`), with the query params.
	ProxyGet(ctx context.Context, svc domain.ServiceRef, path string, params map[string]string) ([]byte, error)
	// RouteGet GETs path from https://{route.Host}, with the query params and
	// the caller's own credentials (a bearer token: what kube-rbac-proxy
	// takes), trusting route.CAData, else the system's roots. It follows no
	// redirect. What answers 401 or 403 is a 401 or a 403.
	RouteGet(ctx context.Context, route domain.RouteRef, path string, params map[string]string) ([]byte, error)

	// Probe asks the API server its version, and counts nodes and pods when allowed.
	// It fails only when the cluster doesn't answer.
	Probe(ctx context.Context) (domain.ClusterProbe, error)
	// PatchStatus merge-patches an object's status, through the status
	// subresource when its type has one, and returns the object as it is after.
	PatchStatus(ctx context.Context, ref domain.ObjectRef, status map[string]any) (domain.Object, error)

	// WaitEstablished waits until the named CustomResourceDefinition serves its types.
	WaitEstablished(ctx context.Context, crd string) error
	// Server is the cluster's API server URL.
	Server() string
}
