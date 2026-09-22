package app

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// Service is the IDP API: every call acts as the caller, on the cluster it names.
type Service struct {
	clusters Clusters
	// fanOutTimeout bounds each cluster's share of a fan-out list.
	fanOutTimeout time.Duration
}

func NewService(clusters Clusters, fanOutTimeout time.Duration) *Service {
	return &Service{clusters: clusters, fanOutTimeout: fanOutTimeout}
}

// Hub is the name of the cluster holding the IDP's own resources.
func (s *Service) Hub() string { return s.clusters.Hub() }

func (s *Service) hub(ctx context.Context) (ClusterAPI, error) {
	return s.clusters.Client(ctx, s.clusters.Hub())
}

// WhoAmI is the caller and the AccessPolicies that name them.
func (s *Service) WhoAmI(ctx context.Context) (domain.Access, error) {
	hub, err := s.hub(ctx)
	if err != nil {
		return domain.Access{}, err
	}
	user, err := hub.WhoAmI(ctx)
	if err != nil {
		return domain.Access{}, err
	}
	list, err := hub.List(ctx, idpList(s.Hub(), "accesspolicies"))
	// Before the CRDs are installed, or without the right to read them, nothing applies.
	if err != nil && !skippable(err) {
		return domain.Access{}, err
	}
	policies := make([]domain.AccessPolicy, 0, len(list.Items))
	for _, o := range list.Items {
		p, err := domain.ParseAccessPolicy(o)
		if err != nil {
			continue
		}
		policies = append(policies, p)
	}
	return domain.EffectiveAccess(user, policies), nil
}

func (s *Service) Discovery(ctx context.Context, cluster string) ([]domain.ResourceType, error) {
	c, err := s.clusters.Client(ctx, cluster)
	if err != nil {
		return nil, err
	}
	return c.Discovery(ctx)
}

// List lists one cluster, or fans out when q.Cluster is a glob. A fan-out skips
// clusters the caller can't read or that don't serve the type, and reports the
// ones that failed alongside a partial result.
func (s *Service) List(ctx context.Context, q domain.ListQuery) (domain.ListResult, error) {
	if !strings.Contains(q.Cluster, "*") {
		l, err := s.listOne(ctx, q)
		if err != nil {
			return domain.ListResult{}, err
		}
		sortObjects(l.Items)
		return domain.ListResult{Items: l.Items, Errors: []domain.ClusterError{}, ResourceVersions: map[string]string{q.Cluster: l.ResourceVersion}}, nil
	}
	clusters, err := s.registered(ctx)
	if err != nil {
		return domain.ListResult{}, err
	}
	var (
		mu     sync.Mutex
		wg     sync.WaitGroup
		result = domain.ListResult{Items: []domain.Object{}, Errors: []domain.ClusterError{}, ResourceVersions: map[string]string{}}
	)
	for _, cluster := range clusters {
		if !domain.Glob(q.Cluster, cluster) {
			continue
		}
		wg.Go(func() {
			cctx, cancel := context.WithTimeout(ctx, s.fanOutTimeout)
			defer cancel()
			one := q
			one.Cluster = cluster
			l, err := s.listOne(cctx, one)
			mu.Lock()
			defer mu.Unlock()
			switch {
			case err == nil:
				result.Items = append(result.Items, l.Items...)
				result.ResourceVersions[cluster] = l.ResourceVersion
			case skippable(err):
			default:
				e := domain.AsError(err)
				if cctx.Err() != nil && ctx.Err() == nil {
					e = domain.Unavailable("cluster %s did not answer within %s", cluster, s.fanOutTimeout)
				}
				result.Errors = append(result.Errors, domain.ClusterError{Cluster: cluster, Status: e.Status, Message: e.Message})
			}
		})
	}
	wg.Wait()
	sortObjects(result.Items)
	slices.SortFunc(result.Errors, func(a, b domain.ClusterError) int { return strings.Compare(a.Cluster, b.Cluster) })
	return result, nil
}

func (s *Service) listOne(ctx context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	c, err := s.clusters.Client(ctx, q.Cluster)
	if err != nil {
		return domain.ObjectList{}, err
	}
	l, err := c.List(ctx, q)
	if err != nil {
		return domain.ObjectList{}, err
	}
	for _, o := range l.Items {
		o[domain.ClusterField] = q.Cluster
	}
	return l, nil
}

// registered is every cluster of the fleet: the hub, and each `Cluster` on it.
func (s *Service) registered(ctx context.Context) ([]string, error) {
	names := []string{s.Hub()}
	hub, err := s.hub(ctx)
	if err != nil {
		return nil, err
	}
	list, err := hub.List(ctx, idpList(s.Hub(), "clusters"))
	if err != nil && !skippable(err) {
		return nil, err
	}
	for _, o := range list.Items {
		if !slices.Contains(names, o.Name()) {
			names = append(names, o.Name())
		}
	}
	return names, nil
}

func (s *Service) Get(ctx context.Context, ref domain.ObjectRef) (domain.Object, error) {
	return s.onCluster(ctx, ref.Cluster, func(c ClusterAPI) (domain.Object, error) { return c.Get(ctx, ref) })
}

func (s *Service) Create(ctx context.Context, cluster string, obj domain.Object) (domain.Object, error) {
	return s.onCluster(ctx, cluster, func(c ClusterAPI) (domain.Object, error) { return c.Create(ctx, clean(obj)) })
}

func (s *Service) Update(ctx context.Context, cluster string, obj domain.Object) (domain.Object, error) {
	return s.onCluster(ctx, cluster, func(c ClusterAPI) (domain.Object, error) { return c.Update(ctx, clean(obj)) })
}

func (s *Service) Apply(ctx context.Context, cluster string, obj domain.Object) (domain.Object, error) {
	return s.onCluster(ctx, cluster, func(c ClusterAPI) (domain.Object, error) {
		o := clean(obj)
		// Status belongs to controllers; an apply that carries it would take it over.
		delete(o, "status")
		return c.Apply(ctx, o)
	})
}

func (s *Service) Patch(ctx context.Context, ref domain.ObjectRef, patch map[string]any) (domain.Object, error) {
	return s.onCluster(ctx, ref.Cluster, func(c ClusterAPI) (domain.Object, error) { return c.Patch(ctx, ref, patch) })
}

func (s *Service) Delete(ctx context.Context, ref domain.ObjectRef) error {
	c, err := s.clusters.Client(ctx, ref.Cluster)
	if err != nil {
		return err
	}
	return c.Delete(ctx, ref)
}

// LogTail is how many lines of a container's log the API returns.
const LogTail = 200

func (s *Service) Logs(ctx context.Context, ref domain.ObjectRef, container string) ([]string, error) {
	c, err := s.clusters.Client(ctx, ref.Cluster)
	if err != nil {
		return nil, err
	}
	return c.Logs(ctx, ref, container, LogTail)
}

// LogFollowTail is how far back a followed log goes at most, however old `since` is.
const LogFollowTail = 5 * LogTail

// FollowLogs streams a container's lines as it writes them, from since, as
// the caller. It returns nil when the container stops writing (it exited or
// restarted) or ctx ends.
func (s *Service) FollowLogs(ctx context.Context, ref domain.ObjectRef, container string, since time.Time, emit func(line string)) error {
	if container == "" {
		return domain.BadRequest("container is required")
	}
	c, err := s.clusters.Client(ctx, ref.Cluster)
	if err != nil {
		return err
	}
	return c.FollowLogs(ctx, ref, container, since, LogFollowTail, emit)
}

// Exec attaches to a new process in a running container. It checks what it
// can before attaching, calling onOpen once the process is about to start, so
// the caller hears about a 403 or a stopped container as an error rather than
// as the output of a failed session.
func (s *Service) Exec(ctx context.Context, ref domain.ObjectRef, container string, command []string, streams domain.ExecStreams, onOpen func()) (int, error) {
	if len(command) == 0 {
		return 0, domain.BadRequest("command is required")
	}
	c, err := s.clusters.Client(ctx, ref.Cluster)
	if err != nil {
		return 0, err
	}
	pod, err := c.Get(ctx, ref)
	if err != nil {
		return 0, err
	}
	if err := runningContainer(pod, container); err != nil {
		return 0, err
	}
	// Kubernetes checks exec as `create` on the subresource: reading a pod never grants a shell in it.
	ok, err := c.CanI(ctx, "create", ref, "exec")
	if err != nil {
		return 0, err
	}
	if !ok {
		return 0, domain.Forbidden(`pods "%s" is forbidden: cannot create resource "pods/exec" in the namespace "%s" in cluster %s`, ref.Name, ref.Namespace, ref.Cluster)
	}
	onOpen()
	return c.Exec(ctx, ref, container, command, streams)
}

func runningContainer(pod domain.Object, container string) error {
	specs, _ := pod.Lookup("spec", "containers").([]any)
	found := false
	for _, c := range specs {
		if m, _ := c.(map[string]any); m["name"] == container {
			found = true
		}
	}
	if !found {
		return domain.BadRequest("container %s is not valid for pod %s", container, pod.Name())
	}
	statuses, _ := pod.Lookup("status", "containerStatuses").([]any)
	for _, st := range statuses {
		m, _ := st.(map[string]any)
		if m["name"] != container {
			continue
		}
		if running := domain.Object(m).Lookup("state", "running"); running != nil {
			return nil
		}
	}
	return domain.BadRequest(`unable to upgrade connection: container not found ("%s")`, container)
}

func (s *Service) onCluster(ctx context.Context, cluster string, fn func(ClusterAPI) (domain.Object, error)) (domain.Object, error) {
	c, err := s.clusters.Client(ctx, cluster)
	if err != nil {
		return nil, err
	}
	obj, err := fn(c)
	if err != nil {
		return nil, err
	}
	obj[domain.ClusterField] = cluster
	return obj, nil
}

// clean drops what the API adds to objects it returns, so an object read from
// the IDP can be written back as is.
func clean(obj domain.Object) domain.Object {
	out := make(domain.Object, len(obj))
	for k, v := range obj {
		if k != domain.ClusterField {
			out[k] = v
		}
	}
	return out
}

func idpList(hub, resource string) domain.ListQuery {
	return domain.ListQuery{TypeRef: domain.TypeRef{Cluster: hub, Group: domain.IDPGroup, Version: domain.IDPVersion, Resource: resource}}
}

// skippable errors mean "nothing here for you": the type isn't served, or the caller can't read it.
func skippable(err error) bool {
	st := domain.StatusOf(err)
	return st == 403 || st == 404
}

func sortObjects(items []domain.Object) {
	slices.SortStableFunc(items, func(a, b domain.Object) int {
		if c := strings.Compare(a.Namespace(), b.Namespace()); c != 0 {
			return c
		}
		if c := strings.Compare(a.Name(), b.Name()); c != 0 {
			return c
		}
		return strings.Compare(fmt.Sprint(a[domain.ClusterField]), fmt.Sprint(b[domain.ClusterField]))
	})
}
