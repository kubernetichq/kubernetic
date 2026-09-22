package app

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// ClusterStatusController keeps the status of every `Cluster` on the hub
// current: it probes each cluster and records whether it answers, its
// version, nodes and pods, and when it last answered.
type ClusterStatusController struct {
	clusters Clusters
	interval time.Duration
	// timeout bounds each cluster's probe.
	timeout time.Duration
	log     *slog.Logger
	now     func() time.Time
}

func NewClusterStatusController(clusters Clusters, interval, timeout time.Duration, log *slog.Logger) *ClusterStatusController {
	return &ClusterStatusController{clusters: clusters, interval: interval, timeout: timeout, log: log, now: time.Now}
}

// Run reconciles now and then every interval, until ctx ends.
func (c *ClusterStatusController) Run(ctx context.Context) {
	t := time.NewTicker(c.interval)
	defer t.Stop()
	for {
		if err := c.Reconcile(ctx); err != nil && ctx.Err() == nil {
			c.log.Warn("cluster status: list clusters", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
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
		return nil
	}
	if err != nil {
		return err
	}
	var wg sync.WaitGroup
	for _, obj := range list.Items {
		wg.Go(func() {
			probe, probeErr := c.probe(ctx, obj.Name())
			prev, _ := obj["status"].(map[string]any)
			status := domain.ClusterStatus(prev, probe, probeErr, c.now())
			ref := domain.ObjectRef{TypeRef: idpList(c.clusters.Hub(), "clusters").TypeRef, Name: obj.Name()}
			if err := hub.PatchStatus(ctx, ref, status); err != nil && ctx.Err() == nil {
				c.log.Warn("cluster status: write", "cluster", obj.Name(), "err", err)
			}
		})
	}
	wg.Wait()
	return nil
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
