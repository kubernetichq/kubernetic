package app

import (
	"context"
	"encoding/json"
	"sync"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// ClusterCandidates are the clusters the caller could register with a
// `Cluster`, as the IDP reaches them by name: the hub first, then, in
// kubeconfig mode, every other context. Clusters reached only through a
// `Cluster`'s `spec.server` aren't among them: the IDP doesn't dial a server
// until a `Cluster` on the hub names it.
func (s *Service) ClusterCandidates(ctx context.Context) ([]domain.ClusterCandidate, error) {
	hub, err := s.hub(ctx)
	if err != nil {
		return nil, err
	}
	out := []domain.ClusterCandidate{}
	// A hub with no API server is no cluster to register (the IDP run locally).
	if hub.Server() != "" {
		out = append(out, domain.ClusterCandidate{Name: s.Hub(), Server: hub.Server(), Provider: domain.GuessProvider(hub.Server()), Hub: true})
	}
	if c, ok := s.clusters.(Contexts); ok {
		out = append(out, c.Contexts()...)
	}
	return out, nil
}

// maxMetricsCandidates bounds how many Services a discovery asks.
const maxMetricsCandidates = 10

// DiscoverMetrics finds the Services on cluster that answer the Prometheus
// HTTP API, as the caller: those that look like a Prometheus or a Thanos
// Querier (domain.MetricsCandidates), each asked through the service proxy,
// as every query to it will be. It needs the right to list Services in every
// namespace; one the caller may not proxy to is still listed, unreachable,
// saying so. Nothing is recorded: the caller chooses, and writes the choice
// to the `Cluster`'s `spec.metrics`.
func (s *Service) DiscoverMetrics(ctx context.Context, cluster string) ([]domain.MetricsCandidate, error) {
	c, err := s.clusters.Client(ctx, cluster)
	if err != nil {
		return nil, err
	}
	services, err := c.List(ctx, domain.ListQuery{TypeRef: domain.TypeRef{Cluster: cluster, Version: "v1", Resource: "services"}})
	if err != nil {
		return nil, err
	}
	found := domain.MetricsCandidates(services.Items)
	if len(found) > maxMetricsCandidates {
		found = found[:maxMetricsCandidates]
	}
	var wg sync.WaitGroup
	for i := range found {
		wg.Go(func() { verifyMetrics(ctx, c, &found[i]) })
	}
	wg.Wait()
	return found, nil
}

// verifyMetrics asks a candidate its build info, which Prometheus and Thanos
// both answer, and falls back to a query for servers that don't.
func verifyMetrics(ctx context.Context, c ClusterAPI, m *domain.MetricsCandidate) {
	var info struct {
		Status string `json:"status"`
		Data   struct {
			Version string `json:"version"`
		} `json:"data"`
	}
	raw, err := c.ProxyGet(ctx, m.Service, "/api/v1/status/buildinfo", nil)
	if err == nil && json.Unmarshal(raw, &info) == nil && info.Status == "success" {
		m.Reachable, m.Version = true, info.Data.Version
		return
	}
	answered := err == nil
	if answered || domain.StatusOf(err) == 404 {
		raw, err = c.ProxyGet(ctx, m.Service, "/api/v1/query", map[string]string{"query": "vector(1)"})
		if err == nil && json.Unmarshal(raw, &info) == nil && info.Status == "success" {
			m.Reachable = true
			return
		}
	}
	switch {
	case err == nil, answered && domain.StatusOf(err) == 404:
		m.Message = "it answers, but not with the Prometheus HTTP API"
	case domain.StatusOf(err) == 403:
		m.Message = "you may not reach it through the API server: that takes get on services/proxy in " + m.Service.Namespace
	default:
		m.Message = err.Error()
	}
}

// QueryRange runs a PromQL range query on cluster's Prometheus, as the
// caller: the Service its `Cluster`'s `spec.metrics` names (never one the
// request names), through the API server's service proxy. It returns what
// Prometheus answered, its `data`. The caller needs get on the Cluster, and
// get on `services/proxy` for that Service.
func (s *Service) QueryRange(ctx context.Context, cluster string, q domain.RangeQuery) (json.RawMessage, error) {
	obj, err := s.Get(ctx, domain.ObjectRef{TypeRef: idpList(s.Hub(), "clusters").TypeRef, Name: cluster})
	if err != nil {
		return nil, err
	}
	svc, err := domain.ClusterMetricsOf(obj)
	if err != nil {
		return nil, err
	}
	c, err := s.clusters.Client(ctx, cluster)
	if err != nil {
		return nil, err
	}
	raw, err := c.ProxyGet(ctx, svc, "/api/v1/query_range", map[string]string{"query": q.Query, "start": q.Start, "end": q.End, "step": q.Step})
	if err != nil {
		return nil, err
	}
	var answer struct {
		Status string          `json:"status"`
		Data   json.RawMessage `json:"data"`
		Error  string          `json:"error"`
	}
	if err := json.Unmarshal(raw, &answer); err != nil {
		return nil, domain.Unavailable("cluster %s: %s/%s doesn't answer with the Prometheus HTTP API", cluster, svc.Namespace, svc.Name)
	}
	if answer.Status != "success" {
		return nil, domain.BadRequest("prometheus: %s", answer.Error)
	}
	return answer.Data, nil
}
