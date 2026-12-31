package app

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// fwdCluster serves pods and services, and forwards: each forward listens at
// once (on local, or `free` for 0) and runs until ctx ends or lose is told.
type fwdCluster struct {
	ClusterAPI
	mu       sync.Mutex
	pods     map[string]domain.Object
	services map[string]domain.Object
	denied   bool
	inUse    map[int]bool
	free     int
	lose     chan struct{}
	// events go to whoever watches.
	events chan domain.WatchEvent
	// calls are the forwards made: pod, local, remote.
	calls [][3]any
}

func (c *fwdCluster) Get(_ context.Context, ref domain.ObjectRef) (domain.Object, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	from := c.pods
	if ref.Resource == "services" {
		from = c.services
	}
	if o, ok := from[ref.Name]; ok {
		return o, nil
	}
	return nil, domain.NotFound(`%s "%s" not found`, ref.Resource, ref.Name)
}

func (c *fwdCluster) List(_ context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	var out []domain.Object
	for _, p := range c.pods {
		if selectorString(p.Labels()) == q.LabelSelector {
			out = append(out, p)
		}
	}
	return domain.ObjectList{Items: out}, nil
}

func (c *fwdCluster) Watch(ctx context.Context, _ domain.ListQuery, _, _ string, fn func(domain.WatchEvent)) error {
	for {
		select {
		case <-ctx.Done():
			return nil
		case e := <-c.events:
			fn(e)
		}
	}
}

func (c *fwdCluster) CanI(context.Context, string, domain.ObjectRef, string) (bool, error) {
	return !c.denied, nil
}

func (c *fwdCluster) PortForward(ctx context.Context, pod domain.ObjectRef, _ string, local, remote int, ready func(int), _ func(error)) error {
	c.mu.Lock()
	c.calls = append(c.calls, [3]any{pod.Name, local, remote})
	busy := c.inUse[local]
	c.mu.Unlock()
	if busy {
		return domain.Conflict("port %d is in use", local)
	}
	if local == 0 {
		local = c.free
	}
	ready(local)
	select {
	case <-ctx.Done():
		return nil
	case <-c.lose:
		return errors.New("lost connection to pod")
	}
}

func (c *fwdCluster) setPods(pods ...domain.Object) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.pods = map[string]domain.Object{}
	for _, p := range pods {
		c.pods[p.Name()] = p
	}
}

func fwdPod(name, phase string, ready bool, ports ...map[string]any) domain.Object {
	cps := []any{}
	for _, p := range ports {
		cps = append(cps, p)
	}
	status := "False"
	if ready {
		status = "True"
	}
	return domain.Object{
		"metadata": map[string]any{"name": name, "namespace": "shop", "labels": map[string]any{"app": "web"}},
		"spec":     map[string]any{"containers": []any{map[string]any{"name": "web", "ports": cps}}},
		"status":   map[string]any{"phase": phase, "conditions": []any{map[string]any{"type": "Ready", "status": status}}},
	}
}

func fwdService(name string, selector map[string]any, ports ...map[string]any) domain.Object {
	ps := []any{}
	for _, p := range ports {
		ps = append(ps, p)
	}
	return domain.Object{
		"metadata": map[string]any{"name": name, "namespace": "shop"},
		"spec":     map[string]any{"selector": selector, "ports": ps},
	}
}

func newFwdCluster() *fwdCluster {
	c := &fwdCluster{free: 54321, lose: make(chan struct{}), events: make(chan domain.WatchEvent), inUse: map[int]bool{}}
	c.setPods(
		fwdPod("web-a", "Running", false, map[string]any{"name": "http", "containerPort": int64(8080)}),
		fwdPod("web-b", "Running", true, map[string]any{"name": "http", "containerPort": int64(8080)}),
		fwdPod("web-c", "Pending", false),
	)
	c.services = map[string]domain.Object{
		"web":      fwdService("web", map[string]any{"app": "web"}, map[string]any{"name": "http", "port": int64(80), "targetPort": "http"}, map[string]any{"name": "dns", "port": int64(53), "protocol": "UDP"}),
		"headless": fwdService("headless", nil, map[string]any{"port": int64(80)}),
		"metrics":  fwdService("metrics", map[string]any{"app": "web"}, map[string]any{"port": int64(9100)}),
	}
	return c
}

func TestResolvePortForward(t *testing.T) {
	target := func(f func(*domain.PortForwardTarget)) domain.PortForwardTarget {
		t := domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Object: "deployment/web"}
		f(&t)
		return t
	}
	tests := []struct {
		name   string
		target domain.PortForwardTarget
		want   podPort
		status int
	}{
		{"a pod's port by number", target(func(t *domain.PortForwardTarget) { t.Pod, t.Port = "web-a", "9000" }), podPort{"web-a", 9000, 9000}, 0},
		{"a pod's port by name", target(func(t *domain.PortForwardTarget) { t.Pod, t.Port = "web-a", "http" }), podPort{"web-a", 8080, 8080}, 0},
		{"a pod not running", target(func(t *domain.PortForwardTarget) { t.Pod, t.Port = "web-c", "80" }), podPort{}, 422},
		{"a pod gone", target(func(t *domain.PortForwardTarget) { t.Pod, t.Port = "web-z", "80" }), podPort{}, 404},
		{"a pod without the named port", target(func(t *domain.PortForwardTarget) { t.Pod, t.Port = "web-a", "grpc" }), podPort{}, 422},
		{"a Service's port to its named target, on a ready pod", target(func(t *domain.PortForwardTarget) { t.Service, t.Port = "web", "80" }), podPort{"web-b", 8080, 80}, 0},
		{"a Service's port by name", target(func(t *domain.PortForwardTarget) { t.Service, t.Port = "web", "http" }), podPort{"web-b", 8080, 80}, 0},
		{"a Service's port without targetPort", target(func(t *domain.PortForwardTarget) { t.Service, t.Port = "metrics", "9100" }), podPort{"web-b", 9100, 9100}, 0},
		{"a Service's UDP port", target(func(t *domain.PortForwardTarget) { t.Service, t.Port = "web", "dns" }), podPort{}, 422},
		{"a Service without the port", target(func(t *domain.PortForwardTarget) { t.Service, t.Port = "web", "443" }), podPort{}, 422},
		{"a Service without a selector", target(func(t *domain.PortForwardTarget) { t.Service, t.Port = "headless", "80" }), podPort{}, 422},
		{"a selector's pods", target(func(t *domain.PortForwardTarget) { t.Selector, t.Port = "app=web", "http" }), podPort{"web-b", 8080, 8080}, 0},
		{"a selector without pods", target(func(t *domain.PortForwardTarget) { t.Selector, t.Port = "app=api", "80" }), podPort{}, 422},
	}
	c := newFwdCluster()
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := resolvePortForward(context.Background(), c, tt.target, false)
			if domain.StatusOf(err) != tt.status && !(tt.status == 0 && err == nil) {
				t.Fatalf("err = %v, want status %d", err, tt.status)
			}
			if got != tt.want {
				t.Errorf("got %+v, want %+v", got, tt.want)
			}
		})
	}
}

func startForwards(t *testing.T, c *fwdCluster) (*Service, *PortForwards) {
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	f := NewPortForwards(ctx, slog.New(slog.DiscardHandler))
	f.retry, f.maxRetry, f.gone = time.Millisecond, time.Millisecond, 20*time.Millisecond
	return NewService(oneClusterFleet{c}, 0, nil).WithPortForwards(f), f
}

func TestStartPortForward(t *testing.T) {
	ctx := context.Background()
	web := domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Service: "web", Port: "http"}

	t.Run("only run locally", func(t *testing.T) {
		_, err := NewService(oneClusterFleet{newFwdCluster()}, 0, nil).StartPortForward(ctx, web, 0)
		if domain.StatusOf(err) != 405 {
			t.Fatalf("err = %v, want 405", err)
		}
	})
	t.Run("one target", func(t *testing.T) {
		svc, _ := startForwards(t, newFwdCluster())
		both := web
		both.Pod = "web-a"
		if _, err := svc.StartPortForward(ctx, both, 0); domain.StatusOf(err) != 400 {
			t.Fatalf("err = %v, want 400", err)
		}
	})
	t.Run("forbidden", func(t *testing.T) {
		c := newFwdCluster()
		c.denied = true
		svc, f := startForwards(t, c)
		if _, err := svc.StartPortForward(ctx, web, 0); domain.StatusOf(err) != 403 {
			t.Fatalf("err = %v, want 403", err)
		}
		if len(f.List()) != 0 || len(c.calls) != 0 {
			t.Errorf("forwarded anyway: %v", c.calls)
		}
	})
	t.Run("a privileged port goes anywhere", func(t *testing.T) {
		c := newFwdCluster()
		svc, _ := startForwards(t, c)
		got, err := svc.StartPortForward(ctx, web, 0)
		if err != nil {
			t.Fatal(err)
		}
		if got.LocalPort != 54321 || got.Pod != "web-b" || got.PodPort != 8080 || got.Phase != domain.PortForwardActive || got.Target.Object != "service/web" {
			t.Errorf("got %+v", got)
		}
	})
	t.Run("its own port when free, else any", func(t *testing.T) {
		c := newFwdCluster()
		svc, _ := startForwards(t, c)
		pod := domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Pod: "web-a", Port: "http"}
		got, err := svc.StartPortForward(ctx, pod, 0)
		if err != nil || got.LocalPort != 8080 {
			t.Fatalf("got %+v, %v; want 8080", got, err)
		}
		c.inUse[8080] = true
		got, err = svc.StartPortForward(ctx, pod, 0)
		if err != nil || got.LocalPort != 54321 {
			t.Fatalf("got %+v, %v; want any", got, err)
		}
		// A port asked for is not a wish.
		if _, err := svc.StartPortForward(ctx, pod, 8080); domain.StatusOf(err) != 409 {
			t.Fatalf("err = %v, want 409", err)
		}
	})
}

func waitFor(t *testing.T, f *PortForwards, ok func(domain.PortForward) bool) domain.PortForward {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if l := f.List(); len(l) == 1 && ok(l[0]) {
			return l[0]
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("never got there: %+v", f.List())
	return domain.PortForward{}
}

func TestPortForwardReconnects(t *testing.T) {
	ctx := context.Background()
	c := newFwdCluster()
	svc, f := startForwards(t, c)
	first, err := svc.StartPortForward(ctx, domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Service: "web", Port: "80"}, 0)
	if err != nil {
		t.Fatal(err)
	}
	// A rollout: the pod goes, another comes; the port stays.
	c.setPods(fwdPod("web-d", "Running", true, map[string]any{"name": "http", "containerPort": int64(8080)}))
	c.lose <- struct{}{}
	got := waitFor(t, f, func(p domain.PortForward) bool { return p.Phase == domain.PortForwardActive && p.Pod == "web-d" })
	if got.LocalPort != first.LocalPort {
		t.Errorf("port %d, want %d kept", got.LocalPort, first.LocalPort)
	}

	// The pod starts terminating: the forward moves before a connection fails on it.
	c.setPods(fwdPod("web-e", "Running", true, map[string]any{"name": "http", "containerPort": int64(8080)}))
	c.events <- domain.WatchEvent{Type: "DELETED", Object: fwdPod("web-d", "Running", true)}
	got = waitFor(t, f, func(p domain.PortForward) bool { return p.Phase == domain.PortForwardActive && p.Pod == "web-e" })
	if got.LocalPort != first.LocalPort {
		t.Errorf("port %d, want %d kept", got.LocalPort, first.LocalPort)
	}

	if err := svc.StopPortForward(got.ID); err != nil {
		t.Fatal(err)
	}
	if len(f.List()) != 0 {
		t.Errorf("still listed: %+v", f.List())
	}
	if err := svc.StopPortForward(got.ID); domain.StatusOf(err) != 404 {
		t.Errorf("err = %v, want 404", err)
	}
}

func TestPortForwardToAPodGone(t *testing.T) {
	c := newFwdCluster()
	svc, f := startForwards(t, c)
	if _, err := svc.StartPortForward(context.Background(), domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Pod: "web-a", Port: "8080"}, 0); err != nil {
		t.Fatal(err)
	}
	c.setPods()
	c.lose <- struct{}{}
	got := waitFor(t, f, func(p domain.PortForward) bool { return p.Phase == domain.PortForwardFailed })
	if got.Message == "" {
		t.Error("failed without saying why")
	}

	// It is back, too late: the forward tries again once told, on its port.
	c.setPods(fwdPod("web-a", "Running", true))
	time.Sleep(10 * time.Millisecond)
	if p := f.List()[0].Phase; p != domain.PortForwardFailed {
		t.Fatalf("phase %s, want it to wait to be told", p)
	}
	if _, err := svc.ReconnectPortForward(got.ID); err != nil {
		t.Fatal(err)
	}
	again := waitFor(t, f, func(p domain.PortForward) bool { return p.Phase == domain.PortForwardActive })
	if again.LocalPort != got.LocalPort || again.Message != "" {
		t.Errorf("got %+v, want port %d and no message", again, got.LocalPort)
	}
	if _, err := svc.ReconnectPortForward("nope"); domain.StatusOf(err) != 404 {
		t.Errorf("err = %v, want 404", err)
	}
}

// A StatefulSet's pod is gone for a moment, then back under its name.
func TestPortForwardToAPodRecreated(t *testing.T) {
	c := newFwdCluster()
	svc, f := startForwards(t, c)
	f.gone = time.Minute
	if _, err := svc.StartPortForward(context.Background(), domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Pod: "web-a", Port: "8080"}, 0); err != nil {
		t.Fatal(err)
	}
	c.setPods()
	c.lose <- struct{}{}
	waitFor(t, f, func(p domain.PortForward) bool {
		return p.Phase == domain.PortForwardReconnecting && strings.Contains(p.Message, "not found")
	})
	c.setPods(fwdPod("web-a", "Running", true))
	waitFor(t, f, func(p domain.PortForward) bool { return p.Phase == domain.PortForwardActive })
}

// Told to reconnect, a forward doesn't wait out its backoff.
func TestPortForwardReconnectNow(t *testing.T) {
	c := newFwdCluster()
	svc, f := startForwards(t, c)
	f.retry, f.maxRetry = time.Hour, time.Hour
	got, err := svc.StartPortForward(context.Background(), domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Service: "web", Port: "80"}, 0)
	if err != nil {
		t.Fatal(err)
	}
	c.setPods()
	c.lose <- struct{}{}
	waitFor(t, f, func(p domain.PortForward) bool { return strings.Contains(p.Message, "no running pod") })
	c.setPods(fwdPod("web-d", "Running", true, map[string]any{"name": "http", "containerPort": int64(8080)}))
	if _, err := svc.ReconnectPortForward(got.ID); err != nil {
		t.Fatal(err)
	}
	waitFor(t, f, func(p domain.PortForward) bool { return p.Phase == domain.PortForwardActive && p.Pod == "web-d" })
}

// Its port taken while it reconnected, a forward waits between tries.
func TestPortForwardBacksOff(t *testing.T) {
	c := newFwdCluster()
	svc, f := startForwards(t, c)
	f.retry, f.maxRetry = 20*time.Millisecond, 20*time.Millisecond
	got, err := svc.StartPortForward(context.Background(), domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Service: "web", Port: "80"}, 0)
	if err != nil {
		t.Fatal(err)
	}
	c.mu.Lock()
	c.inUse[got.LocalPort] = true
	c.mu.Unlock()
	c.lose <- struct{}{}
	time.Sleep(110 * time.Millisecond)
	c.mu.Lock()
	n := len(c.calls)
	c.inUse[got.LocalPort] = false
	c.mu.Unlock()
	if n < 3 || n > 8 {
		t.Errorf("%d forwards tried in 110ms, want one each 20ms", n)
	}
	waitFor(t, f, func(p domain.PortForward) bool { return p.Phase == domain.PortForwardActive })
}

// swapFleet reaches its cluster through what it is given last, as after a sign-in.
type swapFleet struct {
	mu sync.Mutex
	c  ClusterAPI
}

func (f *swapFleet) Hub() string { return "hub" }
func (f *swapFleet) Client(context.Context, string) (ClusterAPI, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.c, nil
}

func TestPortForwardReconnectsOnTheLoginNow(t *testing.T) {
	before, after := newFwdCluster(), newFwdCluster()
	_, f := startForwards(t, before)
	fleet := &swapFleet{c: before}
	svc := NewService(fleet, 0, nil).WithPortForwards(f)
	if _, err := svc.StartPortForward(context.Background(), domain.PortForwardTarget{Cluster: "kind", Namespace: "shop", Pod: "web-a", Port: "8080"}, 0); err != nil {
		t.Fatal(err)
	}
	fleet.mu.Lock()
	fleet.c = after
	fleet.mu.Unlock()
	before.lose <- struct{}{}
	waitFor(t, f, func(domain.PortForward) bool {
		after.mu.Lock()
		defer after.mu.Unlock()
		return len(after.calls) == 1
	})
	before.mu.Lock()
	defer before.mu.Unlock()
	if len(before.calls) != 1 {
		t.Errorf("reconnected with the login before: %v", before.calls)
	}
}
