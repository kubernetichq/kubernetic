package app

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log/slog"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// PortForwardAddress is where forwards listen: this machine only, as
// `kubectl port-forward` does by default.
const PortForwardAddress = "127.0.0.1"

// portForwardStartTimeout bounds how long starting a forward waits for its
// port, and each try at finding its pod again.
const portForwardStartTimeout = 30 * time.Second

// PortForwards are the ports forwarded to pods, run locally: they listen on
// this machine, which is the user's only in kubeconfig mode. They run in the
// background until stopped or the portal exits, so they outlive the request
// that started them and a reload of the config. Unlike `kubectl
// port-forward`, a forward that loses its pod finds another, keeping its
// port: a Service's or a workload's goes on through a rollout.
type PortForwards struct {
	ctx context.Context
	log *slog.Logger
	// retry is the first wait before reconnecting; it doubles up to maxRetry.
	retry, maxRetry time.Duration
	// gone is how long a pod named may be missing before its forward fails: a
	// StatefulSet's comes back under its name.
	gone time.Duration

	mu sync.Mutex
	// clusters are how clusters are reached now: a reload replaces them.
	clusters Clusters
	forwards map[string]*forward
}

type forward struct {
	state  domain.PortForward
	cancel context.CancelFunc
	// again is told to reconnect now, rather than after the wait.
	again chan struct{}
}

// NewPortForwards keeps forwards until ctx ends.
func NewPortForwards(ctx context.Context, log *slog.Logger) *PortForwards {
	return &PortForwards{ctx: ctx, log: log, retry: time.Second, maxRetry: 30 * time.Second, gone: time.Minute, forwards: map[string]*forward{}}
}

// List is every forward, oldest first.
func (p *PortForwards) List() []domain.PortForward {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]domain.PortForward, 0, len(p.forwards))
	for _, f := range p.forwards {
		out = append(out, f.state)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Started.Before(out[j].Started) })
	return out
}

// Stop ends a forward and frees its port.
func (p *PortForwards) Stop(id string) error {
	p.mu.Lock()
	f, ok := p.forwards[id]
	delete(p.forwards, id)
	p.mu.Unlock()
	if !ok {
		return domain.NotFound("no port forward %s", id)
	}
	f.cancel()
	return nil
}

// Reconnect has a forward that lost its pod, or failed, try again now. One
// that is active, or starting, is left alone.
func (p *PortForwards) Reconnect(id string) (domain.PortForward, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	f, ok := p.forwards[id]
	if !ok {
		return domain.PortForward{}, domain.NotFound("no port forward %s", id)
	}
	if f.state.Phase == domain.PortForwardReconnecting || f.state.Phase == domain.PortForwardFailed {
		f.state.Phase = domain.PortForwardReconnecting
		select {
		case f.again <- struct{}{}:
		default:
		}
	}
	return f.state, nil
}

// use has forwards reach clusters through c from now on.
func (p *PortForwards) use(c Clusters) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.clusters = c
}

// client is what reaches cluster now: after a sign-in or a kubeconfig
// change, never the credentials a forward started with.
func (p *PortForwards) client(ctx context.Context, cluster string) (ClusterAPI, error) {
	p.mu.Lock()
	clusters := p.clusters
	p.mu.Unlock()
	return clusters.Client(ctx, cluster)
}

func (p *PortForwards) update(id string, fn func(*domain.PortForward)) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if f, ok := p.forwards[id]; ok {
		fn(&f.state)
	}
}

// PortForwards lists the ports forwarded.
func (s *Service) PortForwards() ([]domain.PortForward, error) {
	if s.forwards == nil {
		return nil, notLocal()
	}
	return s.forwards.List(), nil
}

// StopPortForward ends a forward.
func (s *Service) StopPortForward(id string) error {
	if s.forwards == nil {
		return notLocal()
	}
	return s.forwards.Stop(id)
}

// ReconnectPortForward has a forward that lost its pod, or failed, try again now.
func (s *Service) ReconnectPortForward(id string) (domain.PortForward, error) {
	if s.forwards == nil {
		return domain.PortForward{}, notLocal()
	}
	return s.forwards.Reconnect(id)
}

func notLocal() error {
	return domain.MethodNotAllowed("port forwarding listens on this machine: only the portal run locally (auth.mode kubeconfig) does it")
}

// StartPortForward forwards a port on this machine to t's pod, as the caller:
// localPort, or with 0 the pod's own port number when that is free (and not
// a privileged one), else any. It returns once the port is listening, or
// with why it can't be: the pod not found or not running, no such port,
// no `create` on `pods/portforward`, the port in use (409).
func (s *Service) StartPortForward(ctx context.Context, t domain.PortForwardTarget, localPort int) (domain.PortForward, error) {
	if s.forwards == nil {
		return domain.PortForward{}, notLocal()
	}
	set := 0
	for _, v := range []string{t.Pod, t.Service, t.Selector} {
		if v != "" {
			set++
		}
	}
	if set != 1 {
		return domain.PortForward{}, domain.BadRequest("name exactly one of pod, service and selector")
	}
	if t.Namespace == "" || t.Port == "" {
		return domain.PortForward{}, domain.BadRequest("namespace and port are required")
	}
	if localPort < 0 || localPort > 65535 {
		return domain.PortForward{}, domain.BadRequest("localPort %d is not a port", localPort)
	}
	if t.Object == "" {
		t.Object = "pod/" + t.Pod
		if t.Service != "" {
			t.Object = "service/" + t.Service
		}
	}
	c, err := s.clusters.Client(ctx, t.Cluster)
	if err != nil {
		return domain.PortForward{}, err
	}
	to, err := resolvePortForward(ctx, c, t, false)
	if err != nil {
		return domain.PortForward{}, err
	}
	// Kubernetes checks it as `create` on the subresource, as exec.
	ref := podObject(t.Cluster, t.Namespace, to.pod)
	ok, err := c.CanI(ctx, "create", ref, "portforward")
	if err != nil {
		return domain.PortForward{}, err
	}
	if !ok {
		return domain.PortForward{}, domain.Forbidden(`pods "%s" is forbidden: cannot create resource "pods/portforward" in the namespace "%s" in cluster %s`, to.pod, t.Namespace, t.Cluster)
	}

	local, preferred := localPort, false
	if local == 0 && to.number >= 1024 {
		local, preferred = to.number, true
	}
	f, err := s.forwards.start(ctx, c, t, to, local)
	// Their own port number was only a wish.
	if preferred && domain.StatusOf(err) == 409 {
		f, err = s.forwards.start(ctx, c, t, to, 0)
	}
	return f, err
}

// start runs a forward in the background and waits for it to listen.
func (p *PortForwards) start(ctx context.Context, c ClusterAPI, t domain.PortForwardTarget, to podPort, local int) (domain.PortForward, error) {
	id := newForwardID()
	fctx, cancel := context.WithCancel(p.ctx)
	f := &forward{cancel: cancel, again: make(chan struct{}, 1), state: domain.PortForward{
		ID: id, Target: t, Address: PortForwardAddress, Pod: to.pod, PodPort: to.port,
		Phase: domain.PortForwardStarting, Started: time.Now(),
	}}
	p.mu.Lock()
	p.forwards[id] = f
	p.mu.Unlock()

	started := make(chan error, 1)
	go p.run(fctx, c, f, id, t, to, local, started)
	timeout := time.NewTimer(portForwardStartTimeout)
	defer timeout.Stop()
	var err error
	select {
	case err = <-started:
	case <-ctx.Done():
		err = ctx.Err()
	case <-timeout.C:
		err = domain.Unavailable("pod %s didn't take the port forward within %s", to.pod, portForwardStartTimeout)
	}
	if err != nil {
		_ = p.Stop(id)
		return domain.PortForward{}, err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return f.state, nil
}

// run forwards until ctx ends, finding a pod again whenever the one it
// forwards to goes. A Service's or a selector's moves once its pod starts
// terminating and another is ready, so a rollout fails no connection; else
// it finds another once a connection finds its pod gone. started hears
// once: nil when it first listens, else why it couldn't.
func (p *PortForwards) run(ctx context.Context, c ClusterAPI, f *forward, id string, t domain.PortForwardTarget, to podPort, local int, started chan<- error) {
	first := true
	// tries counts the reconnects since it last held.
	tries := 0
	for {
		pod := podObject(t.Cluster, t.Namespace, to.pod)
		session, end := context.WithCancel(ctx)
		moved := make(chan podPort, 1)
		if t.Pod == "" {
			go p.follow(session, t, to.pod, moved, end)
		}
		var since time.Time
		ready := func(port int) {
			local, since = port, time.Now()
			p.update(id, func(s *domain.PortForward) {
				s.Phase, s.Message, s.LastError, s.LocalPort, s.Pod, s.PodPort = domain.PortForwardActive, "", "", port, to.pod, to.port
				// Asked for while it was connecting: it has.
				select {
				case <-f.again:
				default:
				}
			})
			if first {
				first = false
				started <- nil
			}
		}
		connErr := func(err error) {
			p.update(id, func(s *domain.PortForward) { s.LastError = err.Error() })
		}
		err := c.PortForward(session, pod, PortForwardAddress, local, to.port, ready, connErr)
		end()
		if ctx.Err() != nil {
			return
		}
		if first {
			if err == nil {
				err = domain.Unavailable("pod %s went before the port forward started", to.pod)
			}
			started <- err
			return
		}
		why := "lost connection to pod " + to.pod
		if err != nil {
			why = err.Error()
		}
		select {
		case next := <-moved:
			if now, err := p.client(ctx, t.Cluster); err == nil {
				p.log.Info("port forward moved", "forward", t.Object, "port", local, "from", to.pod, "to", next.pod)
				c, to = now, next
				continue
			}
		default:
		}
		if !since.IsZero() && time.Since(since) > p.retry {
			tries = 0
		}
		p.log.Info("port forward reconnecting", "forward", t.Object, "port", local, "reason", why)
		var ok bool
		if c, to, ok = p.reconnect(ctx, f, id, t, why, &tries); !ok {
			return
		}
	}
}

// reconnect finds a pod for t again, waiting longer before each try after
// the first, or until told to try now. A pod t names that stays gone fails
// the forward, which then waits to be told. It returns false when ctx ends.
func (p *PortForwards) reconnect(ctx context.Context, f *forward, id string, t domain.PortForwardTarget, why string, tries *int) (ClusterAPI, podPort, bool) {
	// missing is since when the pod t names is gone.
	var missing time.Time
	for {
		p.update(id, func(s *domain.PortForward) {
			s.Phase, s.Message, s.Pod = domain.PortForwardReconnecting, why, ""
		})
		if *tries > 0 {
			wait := p.retry
			for i := 1; i < *tries && wait < p.maxRetry; i++ {
				wait *= 2
			}
			select {
			case <-ctx.Done():
				return nil, podPort{}, false
			case <-f.again:
				*tries = 0
			case <-time.After(min(wait, p.maxRetry)):
			}
		}
		*tries++
		c, next, gone, err := p.find(ctx, t)
		if err == nil {
			return c, next, true
		}
		if ctx.Err() != nil {
			return nil, podPort{}, false
		}
		why = err.Error()
		if !gone {
			missing = time.Time{}
			continue
		}
		if missing.IsZero() {
			missing = time.Now()
		}
		if time.Since(missing) < p.gone {
			continue
		}
		p.update(id, func(s *domain.PortForward) { s.Phase, s.Message = domain.PortForwardFailed, why })
		select {
		case <-ctx.Done():
			return nil, podPort{}, false
		case <-f.again:
			*tries, missing = 0, time.Time{}
		}
	}
}

// find is a pod for t and what reaches its cluster now. gone says that the
// pod t names isn't there: a Service or a workload gets new ones.
func (p *PortForwards) find(ctx context.Context, t domain.PortForwardTarget) (c ClusterAPI, to podPort, gone bool, err error) {
	ctx, cancel := context.WithTimeout(ctx, portForwardStartTimeout)
	defer cancel()
	if c, err = p.client(ctx, t.Cluster); err != nil {
		return nil, podPort{}, false, err
	}
	to, err = resolvePortForward(ctx, c, t, false)
	return c, to, t.Pod != "" && domain.StatusOf(err) == 404, err
}

// follow waits for the pod a session forwards to (from) to start going, then
// for another ready one of t's, which it sends to moved before ending the
// session. Until then, the pod going still takes connections.
func (p *PortForwards) follow(ctx context.Context, t domain.PortForwardTarget, from string, moved chan<- podPort, end func()) {
	p.awaitLeaving(ctx, podObject(t.Cluster, t.Namespace, from))
	for ctx.Err() == nil {
		if c, err := p.client(ctx, t.Cluster); err == nil {
			if next, err := resolvePortForward(ctx, c, t, true); err == nil && next.pod != from {
				moved <- next
				end()
				return
			}
		}
		pause(ctx, p.retry)
	}
}

// awaitLeaving returns once the pod starts terminating or is gone, or ctx
// ends: watching it, or asking again every maxRetry where it can't watch.
func (p *PortForwards) awaitLeaving(ctx context.Context, pod domain.ObjectRef) {
	q := domain.ListQuery{TypeRef: pod.TypeRef, Namespace: pod.Namespace}
	for ctx.Err() == nil {
		// Asked each time: a sign-in ends the watches on the login before it.
		c, err := p.client(ctx, pod.Cluster)
		var obj domain.Object
		if err == nil {
			obj, err = c.Get(ctx, pod)
			if domain.StatusOf(err) == 404 || (err == nil && leaving(obj)) {
				return
			}
		}
		wait := p.maxRetry
		if err == nil {
			rv, _ := obj.Lookup("metadata", "resourceVersion").(string)
			watch, stop := context.WithCancel(ctx)
			var left atomic.Bool
			err = c.Watch(watch, q, pod.Name, rv, func(e domain.WatchEvent) {
				if e.Type == domain.Deleted || (e.Object != nil && leaving(e.Object)) {
					left.Store(true)
					stop()
				}
			})
			stop()
			if left.Load() {
				return
			}
			if err == nil {
				wait = p.retry
			}
		}
		pause(ctx, wait)
	}
}

// pause waits for d, or until ctx ends.
func pause(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

// leaving is a pod terminating, or no longer running.
func leaving(pod domain.Object) bool {
	phase, _ := pod.Lookup("status", "phase").(string)
	return pod.Lookup("metadata", "deletionTimestamp") != nil || phase != "Running"
}

func newForwardID() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func podObject(cluster, namespace, name string) domain.ObjectRef {
	return domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: cluster, Version: "v1", Resource: "pods"}, Namespace: namespace, Name: name}
}

// podPort is where a forward goes: a pod, its port, and the number to offer
// on this machine (a Service's port, else the pod's).
type podPort struct {
	pod    string
	port   int
	number int
}

// resolvePortForward finds the pod and port t goes to, as `kubectl
// port-forward` does: a Service's port to its target port on one of the pods
// it selects; a selector's to one of its pods; ready pods first, and with
// readyOnly only those.
func resolvePortForward(ctx context.Context, c ClusterAPI, t domain.PortForwardTarget, readyOnly bool) (podPort, error) {
	if t.Pod != "" {
		pod, err := c.Get(ctx, podObject(t.Cluster, t.Namespace, t.Pod))
		if err != nil {
			return podPort{}, err
		}
		if leaving(pod) {
			phase, _ := pod.Lookup("status", "phase").(string)
			if pod.Lookup("metadata", "deletionTimestamp") != nil {
				phase = "Terminating"
			}
			return podPort{}, domain.Invalid("pod %s is not running (%s)", t.Pod, phase)
		}
		port, err := containerPort(pod, t.Port)
		if err != nil {
			return podPort{}, err
		}
		return podPort{pod: t.Pod, port: port, number: port}, nil
	}
	selector, target := t.Selector, t.Port
	number := 0
	if t.Service != "" {
		svc, err := c.Get(ctx, domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: t.Cluster, Version: "v1", Resource: "services"}, Namespace: t.Namespace, Name: t.Service})
		if err != nil {
			return podPort{}, err
		}
		sel, _ := svc.Lookup("spec", "selector").(map[string]any)
		if len(sel) == 0 {
			return podPort{}, domain.Invalid("service %s has no selector: there is no pod to forward to", t.Service)
		}
		selector = selectorString(sel)
		number, target, err = servicePort(svc, t.Port)
		if err != nil {
			return podPort{}, err
		}
	}
	list, err := c.List(ctx, domain.ListQuery{TypeRef: domain.TypeRef{Cluster: t.Cluster, Version: "v1", Resource: "pods"}, Namespace: t.Namespace, LabelSelector: selector})
	if err != nil {
		return podPort{}, err
	}
	pod := pickPod(list.Items, readyOnly)
	if pod == nil {
		return podPort{}, domain.Invalid("no running pod of %s to forward to", t.Object)
	}
	port, err := containerPort(pod, target)
	if err != nil {
		return podPort{}, err
	}
	if number == 0 {
		number = port
	}
	return podPort{pod: pod.Name(), port: port, number: number}, nil
}

// pickPod is the first ready pod by name, else (unless readyOnly) the first running one.
func pickPod(pods []domain.Object, readyOnly bool) domain.Object {
	pods = slices.Clone(pods)
	sort.Slice(pods, func(i, j int) bool { return pods[i].Name() < pods[j].Name() })
	var running domain.Object
	for _, p := range pods {
		if leaving(p) {
			continue
		}
		if podReady(p) {
			return p
		}
		if running == nil && !readyOnly {
			running = p
		}
	}
	return running
}

func podReady(pod domain.Object) bool {
	conds, _ := pod.Lookup("status", "conditions").([]any)
	for _, c := range conds {
		if m, _ := c.(map[string]any); m["type"] == "Ready" {
			return m["status"] == "True"
		}
	}
	return false
}

// servicePort finds port among a Service's, by number or name: its number,
// and the target port on its pods (a number or a container port's name).
func servicePort(svc domain.Object, port string) (int, string, error) {
	ports, _ := svc.Lookup("spec", "ports").([]any)
	for _, p := range ports {
		m, _ := p.(map[string]any)
		number, _ := asInt(m["port"])
		if m["name"] != port && strconv.Itoa(number) != port {
			continue
		}
		if proto, _ := m["protocol"].(string); proto != "" && proto != "TCP" {
			return 0, "", domain.Invalid("port %s of service %s is %s: only TCP is forwarded", port, svc.Name(), proto)
		}
		switch tp := m["targetPort"].(type) {
		case string:
			return number, tp, nil
		case nil:
			return number, strconv.Itoa(number), nil
		default:
			n, _ := asInt(tp)
			return number, strconv.Itoa(n), nil
		}
	}
	return 0, "", domain.Invalid("service %s has no port %s", svc.Name(), port)
}

// containerPort is port on a pod: a number as it is, or a container port's name.
func containerPort(pod domain.Object, port string) (int, error) {
	if n, err := strconv.Atoi(port); err == nil {
		if n < 1 || n > 65535 {
			return 0, domain.BadRequest("port %d is not a port", n)
		}
		return n, nil
	}
	containers, _ := pod.Lookup("spec", "containers").([]any)
	for _, c := range containers {
		ports, _ := domain.Object(asMap(c)).Lookup("ports").([]any)
		for _, p := range ports {
			if m := asMap(p); m["name"] == port {
				n, _ := asInt(m["containerPort"])
				return n, nil
			}
		}
	}
	return 0, domain.Invalid("pod %s has no port named %s", pod.Name(), port)
}

func asMap(v any) map[string]any { m, _ := v.(map[string]any); return m }

func asInt(v any) (int, bool) {
	switch n := v.(type) {
	case int:
		return n, true
	case int64:
		return int(n), true
	case float64:
		return int(n), true
	}
	return 0, false
}

func selectorString(sel map[string]any) string {
	terms := make([]string, 0, len(sel))
	for k, v := range sel {
		terms = append(terms, fmt.Sprintf("%s=%v", k, v))
	}
	sort.Strings(terms)
	return strings.Join(terms, ",")
}
