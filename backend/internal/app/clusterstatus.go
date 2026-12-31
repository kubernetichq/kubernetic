package app

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// ClusterStatusController keeps the status of every `Cluster` on the hub
// current: it probes each cluster and records whether it answers, its
// version, nodes and pods, and when it last answered.
type ClusterStatusController struct {
	clusters Clusters
	interval time.Duration
	// timeout bounds each cluster's probe.
	timeout time.Duration
	// phases, when set, learns every cluster's phase after each pass.
	phases ClusterPhases
	log    *slog.Logger
	now    func() time.Time
}

func NewClusterStatusController(clusters Clusters, interval, timeout time.Duration, phases ClusterPhases, log *slog.Logger) *ClusterStatusController {
	return &ClusterStatusController{clusters: clusters, interval: interval, timeout: timeout, phases: phases, log: log, now: time.Now}
}

// Run reconciles now and then every interval, until ctx ends.
func (c *ClusterStatusController) Run(ctx context.Context) {
	t := time.NewTicker(c.interval)
	defer t.Stop()
	// A cluster signed in to again, or whose kubeconfig changed, is probed
	// at once: its status follows what reaches it now.
	var changed <-chan struct{}
	if ch, ok := c.clusters.(Changes); ok {
		changed = ch.Changed()
	}
	for {
		if err := c.Reconcile(ctx); err != nil && ctx.Err() == nil {
			c.log.Warn("cluster status: list clusters", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-changed:
			c.log.Info("cluster status: a cluster is reached anew, probing at once")
		}
	}
}

// Reconcile probes every registered cluster and writes its status. Before the
// IDP is installed there are none, and nothing to do.
func (c *ClusterStatusController) Reconcile(ctx context.Context) error {
	hub, err := c.clusters.Client(ctx, c.clusters.Hub())
	if err != nil {
		return err
	}
	list, err := hub.List(ctx, idpList(c.clusters.Hub(), "clusters"))
	if domain.StatusOf(err) == 404 {
		c.report(map[string]string{})
		return nil
	}
	if err != nil {
		return err
	}
	var (
		wg     sync.WaitGroup
		mu     sync.Mutex
		phases = make(map[string]string, len(list.Items))
	)
	for _, obj := range list.Items {
		wg.Go(func() {
			probe, probeErr := c.probe(ctx, obj.Name())
			prev, _ := obj["status"].(map[string]any)
			status := domain.ClusterStatus(prev, probe, probeErr, c.now())
			if was, _ := prev["phase"].(string); was != status["phase"] {
				c.log.Info("cluster status", "cluster", obj.Name(), "phase", status["phase"], "was", was, "message", status["message"])
			}
			mu.Lock()
			phases[obj.Name()], _ = status["phase"].(string)
			mu.Unlock()
			ref := domain.ObjectRef{TypeRef: idpList(c.clusters.Hub(), "clusters").TypeRef, Name: obj.Name()}
			if _, err := hub.PatchStatus(ctx, ref, status); err != nil && ctx.Err() == nil {
				c.log.Warn("cluster status: write", "cluster", obj.Name(), "err", err)
			}
		})
	}
	wg.Wait()
	c.report(phases)
	return nil
}

func (c *ClusterStatusController) report(phases map[string]string) {
	if c.phases != nil {
		c.phases.SetClusterPhases(phases)
	}
}

func (c *ClusterStatusController) probe(ctx context.Context, cluster string) (domain.ClusterProbe, error) {
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	api, err := c.clusters.Client(ctx, cluster)
	if err != nil {
		return domain.ClusterProbe{}, err
	}
	return api.Probe(ctx)
}
