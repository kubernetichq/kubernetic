package app

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// Service is the IDP API: every call acts as the caller, on the cluster it names.
type Service struct {
	clusters Clusters
	// fanOutTimeout bounds each cluster's share of a fan-out list.
	fanOutTimeout time.Duration
	// builtIns are served on the hub, under whatever the hub holds; nil for none.
	builtIns *BuiltIns
	// forwards are the ports forwarded on this machine, run locally; nil otherwise.
	forwards *PortForwards
}

func NewService(clusters Clusters, fanOutTimeout time.Duration, builtIns *BuiltIns) *Service {
	return &Service{clusters: clusters, fanOutTimeout: fanOutTimeout, builtIns: builtIns}
}

// WithPortForwards has the Service forward ports on this machine, run locally.
func (s *Service) WithPortForwards(f *PortForwards) *Service {
	if f != nil {
		f.use(s.clusters)
	}
	s.forwards = f
	return s
}

// Hub is the name of the cluster holding the IDP's own resources.
func (s *Service) Hub() string { return s.clusters.Hub() }

// DefaultCluster is the cluster to start from: the hub, unless the hub is not
// a Kubernetes cluster (see the DefaultCluster port).
func (s *Service) DefaultCluster() string {
	if d, ok := s.clusters.(DefaultCluster); ok {
		return d.DefaultCluster()
	}
	return s.Hub()
}

// Login signs the caller in to cluster again, after a LoginRequired error.
func (s *Service) Login(ctx context.Context, cluster string) error {
	l, ok := s.clusters.(Logins)
	if !ok {
		return domain.MethodNotAllowed("signing in to a cluster is not something this auth mode does")
	}
	return l.Login(ctx, cluster)
}

// License is what the installation may reach and how much of it is used: a
// 404 where nothing is licensed (run locally, or a build without ee/).
func (s *Service) License(ctx context.Context) (domain.License, error) {
	l, ok := s.clusters.(Licenses)
	if !ok {
		return domain.License{}, domain.NotFound("no license applies here: every cluster is free")
	}
	return l.License(ctx)
}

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
	// With no AccessPolicies on the hub (none yet, or not even their type), the
	// UI hides nothing and RBAC alone answers. Without the right to read them,
	// none applies to the caller.
	if (err == nil && len(list.Items) == 0) || domain.StatusOf(err) == 404 {
		return domain.UnconfiguredAccess(user), nil
	}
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
	types, err := c.Discovery(ctx)
	if err != nil || cluster != s.Hub() || s.builtIns == nil {
		return types, err
	}
	// The hub serves the IDP's types, from the IDP itself until they are installed.
	if !slices.ContainsFunc(types, func(t domain.ResourceType) bool { return t.Group == domain.IDPGroup }) {
		types = append(types, s.builtIns.Types()...)
	}
	return types, nil
}

// List lists one cluster, or fans out when q.Cluster is a glob. A fan-out skips
// clusters the caller can't read or that don't serve the type, and reports the
// ones that failed alongside a partial result.
//
// Unless no cluster answered and one refused the caller: then nothing was
// skipped for the sake of the rest, and an empty list would pass a 403 off as
// "there are none". The fan-out fails with that 403, as listing the one
// cluster would.
func (s *Service) List(ctx context.Context, q domain.ListQuery) (domain.ListResult, error) {
	if !strings.Contains(q.Cluster, "*") {
		l, err := s.listOne(ctx, q)
		if err != nil {
			return domain.ListResult{}, err
		}
		sortObjects(l.Items)
		return domain.ListResult{Items: l.Items, Columns: l.Columns, Errors: []domain.ClusterError{}, ResourceVersions: map[string]string{q.Cluster: l.ResourceVersion}}, nil
	}
	clusters, err := s.registered(ctx)
	if err != nil {
		return domain.ListResult{}, err
	}
	var (
		mu     sync.Mutex
		wg     sync.WaitGroup
		result = domain.ListResult{Items: []domain.Object{}, Errors: []domain.ClusterError{}, ResourceVersions: map[string]string{}}
		// forbidden is the 403 of the first cluster, by name, that refused the caller.
		forbidden        *domain.Error
		forbiddenCluster string
		// columns is each cluster's table columns, merged in the clusters' order once all answered.
		columns = map[string][]domain.TableColumn{}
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
				columns[cluster] = l.Columns
			case skippable(err):
				if e := domain.AsError(err); e.Status == 403 && (forbidden == nil || cluster < forbiddenCluster) {
					forbidden, forbiddenCluster = e, cluster
				}
			default:
				e := domain.AsError(err)
				if cctx.Err() != nil && ctx.Err() == nil {
					e = domain.Unavailable("cluster %s did not answer within %s", cluster, s.fanOutTimeout)
				}
				result.Errors = append(result.Errors, domain.ClusterError{Cluster: cluster, Status: e.Status, Reason: e.Reason, Message: e.Message})
			}
		})
	}
	wg.Wait()
	if forbidden != nil && len(result.ResourceVersions) == 0 && len(result.Errors) == 0 {
		return domain.ListResult{}, forbidden
	}
	for _, cluster := range clusters {
		result.Columns = domain.MergeColumns(result.Columns, columns[cluster])
	}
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
	if s.isBuiltInType(q.TypeRef) {
		l, err = s.withBuiltIns(c, q, l, err)
	}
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
	return s.onCluster(ctx, ref.Cluster, func(c ClusterAPI) (domain.Object, error) {
		obj, err := c.Get(ctx, ref)
		if s.isBuiltInType(ref.TypeRef) {
			return s.getBuiltIn(ctx, c, ref, obj, err)
		}
		return obj, err
	})
}

func (s *Service) Create(ctx context.Context, cluster string, obj domain.Object) (domain.Object, error) {
	return s.onCluster(ctx, cluster, func(c ClusterAPI) (domain.Object, error) {
		o := clean(obj)
		if resource, ok := s.builtInResource(cluster, o); ok {
			created, err := s.createOnHub(ctx, c, o)
			return s.tagged(resource, created, err)
		}
		return c.Create(ctx, o)
	})
}

// Update replaces obj. Updating an original the hub doesn't hold customizes it.
func (s *Service) Update(ctx context.Context, cluster string, obj domain.Object) (domain.Object, error) {
	return s.onCluster(ctx, cluster, func(c ClusterAPI) (domain.Object, error) {
		o := clean(obj)
		updated, err := c.Update(ctx, o)
		resource, ok := s.builtInResource(cluster, o)
		if !ok {
			return updated, err
		}
		if _, orig := s.builtIns.find(resource, o.Name()); orig && domain.StatusOf(err) == 404 {
			updated, err = s.customize(ctx, c, o)
		}
		return s.tagged(resource, updated, err)
	})
}

func (s *Service) Apply(ctx context.Context, cluster string, obj domain.Object) (domain.Object, error) {
	return s.onCluster(ctx, cluster, func(c ClusterAPI) (domain.Object, error) {
		o := clean(obj)
		// Status belongs to controllers; an apply that carries it would take it over.
		delete(o, "status")
		applied, err := c.Apply(ctx, o)
		if resource, ok := s.builtInResource(cluster, o); ok {
			return s.tagged(resource, applied, err)
		}
		return applied, err
	})
}

// Patch merge-patches an object. Patching an original the hub doesn't hold
// customizes it.
func (s *Service) Patch(ctx context.Context, ref domain.ObjectRef, patch map[string]any) (domain.Object, error) {
	return s.onCluster(ctx, ref.Cluster, func(c ClusterAPI) (domain.Object, error) {
		patched, err := c.Patch(ctx, ref, patch)
		if !s.isBuiltInType(ref.TypeRef) {
			return patched, err
		}
		if orig, ok := s.builtIns.original(ref.Resource, ref.Name, ref.Cluster); ok && domain.StatusOf(err) == 404 {
			next, _ := mergePatch(map[string]any(orig), patch).(map[string]any)
			patched, err = s.customize(ctx, c, clean(next))
		}
		return s.tagged(ref.Resource, patched, err)
	})
}

// PatchStatus merge-patches what a controller reads of an object's status, as
// the user: for those told what to do there (Argo Rollouts' promote and
// abort). RBAC answers for the type's status subresource. The portal's own
// types have none a user writes.
func (s *Service) PatchStatus(ctx context.Context, ref domain.ObjectRef, patch map[string]any) (domain.Object, error) {
	status, ok := patch["status"].(map[string]any)
	if !ok || len(patch) != 1 {
		return nil, domain.BadRequest("a patch of the status subresource holds status, and nothing else")
	}
	if ref.Group == domain.IDPGroup {
		return nil, domain.MethodNotAllowed("the status of the portal's own %s is written by its controllers", ref.Resource)
	}
	return s.onCluster(ctx, ref.Cluster, func(c ClusterAPI) (domain.Object, error) {
		return c.PatchStatus(ctx, ref, status)
	})
}

// Delete deletes an object. Deleting what replaces an original brings the
// original back; originals themselves can't be deleted.
func (s *Service) Delete(ctx context.Context, ref domain.ObjectRef) error {
	c, err := s.clusters.Client(ctx, ref.Cluster)
	if err != nil {
		return err
	}
	err = c.Delete(ctx, ref)
	if s.isBuiltInType(ref.TypeRef) && domain.StatusOf(err) == 404 {
		if orig, ok := s.builtIns.find(ref.Resource, ref.Name); ok {
			return domain.MethodNotAllowed("%s %q ships with Kubernetic and can't be deleted. Editing it saves a customized copy on the hub; deleting that brings this one back.", orig.Kind(), ref.Name)
		}
	}
	return err
}

// builtInResource is the resource of obj when it is of one of the IDP's types on the hub.
func (s *Service) builtInResource(cluster string, obj domain.Object) (string, bool) {
	if s.builtIns == nil || cluster != s.Hub() {
		return "", false
	}
	for _, t := range s.builtIns.types {
		if obj.APIVersion() == t.Group+"/"+t.Version && obj.Kind() == t.Kind {
			return t.Resource, true
		}
	}
	return "", false
}

// tagged tags obj, just written to the hub, when it replaces an original.
func (s *Service) tagged(resource string, obj domain.Object, err error) (domain.Object, error) {
	if err != nil {
		return nil, err
	}
	return s.tagCustomized(resource, obj), nil
}

// LogTail is how many lines of a container's log the API returns: as many as
// the UI keeps of one (MAX_LOG_LINES in ui/src/api/watch.ts).
const LogTail = 1000

func (s *Service) Logs(ctx context.Context, ref domain.ObjectRef, container string, previous bool) ([]string, error) {
	c, err := s.clusters.Client(ctx, ref.Cluster)
	if err != nil {
		return nil, err
	}
	return c.Logs(ctx, ref, container, previous, LogTail)
}

// LogFollowTail is how far back a followed log goes at most, however old `since` is.
const LogFollowTail = LogTail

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
		if !domain.IsClientField(k) {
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
