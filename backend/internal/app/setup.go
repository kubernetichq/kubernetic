package app

import (
	"context"
	"encoding/json"
	"slices"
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
// to the `Cluster`'s `spec.metrics`. On OpenShift, its own querier is
// offered by its Route instead (openShiftMonitoring).
func (s *Service) DiscoverMetrics(ctx context.Context, cluster string) ([]domain.MetricsCandidate, error) {
	c, err := s.clusters.Client(ctx, cluster)
	if err != nil {
		return nil, err
	}
	services, err := c.List(ctx, domain.ListQuery{TypeRef: domain.TypeRef{Cluster: cluster, Version: "v1", Resource: "services"}})
	if err != nil {
		return nil, err
	}
	found := openShiftMonitoring(ctx, c, cluster, domain.MetricsCandidates(services.Items))
	if len(found) > maxMetricsCandidates {
		found = found[:maxMetricsCandidates]
	}
	var wg sync.WaitGroup
	for i := range found {
		if found[i].Message == "" {
			wg.Go(func() { verifyMetrics(ctx, c, &found[i]) })
		}
	}
	wg.Wait()
	return found, nil
}

// openShiftMonitoring puts OpenShift's own querier, by its Route, in place of
// the Services of `openshift-monitoring`: each of their ports takes a bearer
// token, which the API server drops before the service proxy, so none of them
// ever answers through it. The Route's host and the router's CA are read
// now, as the caller, to be recorded: those who may query it may read
// neither. Found unchanged on any other cluster.
func openShiftMonitoring(ctx context.Context, c ClusterAPI, cluster string, found []domain.MetricsCandidate) []domain.MetricsCandidate {
	ns, name := domain.OpenShiftMonitoringNamespace, domain.OpenShiftQuerier
	if !slices.ContainsFunc(found, func(m domain.MetricsCandidate) bool { return m.Service.Namespace == ns && m.Service.Name == name }) {
		return found
	}
	others := slices.DeleteFunc(slices.Clone(found), func(m domain.MetricsCandidate) bool { return m.Service.Namespace == ns })
	route := &domain.RouteRef{Namespace: ns, Name: name}
	m := domain.MetricsCandidate{Kind: domain.MetricsThanos, MetricsTarget: domain.MetricsTarget{Route: route}}
	obj, err := c.Get(ctx, domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: cluster, Group: "route.openshift.io", Version: "v1", Resource: "routes"}, Namespace: ns, Name: name})
	switch {
	case domain.StatusOf(err) == 403:
		m.Message = "you may not read its Route, which registering it needs: that takes get on routes in " + ns
	case domain.StatusOf(err) == 404:
		m.Message = "OpenShift's querier has no Route here: it is only reachable inside the cluster"
	case err != nil:
		m.Message = err.Error()
	default:
		if route.Host = domain.RouteHost(obj); route.Host == "" {
			m.Message = "its Route has no host served over TLS"
		}
	}
	// The router's CA, which signs the Route's certificate unless the cluster has one of its own: else the system's roots.
	ca, err := c.Get(ctx, domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: cluster, Version: "v1", Resource: "configmaps"}, Namespace: "openshift-config-managed", Name: "default-ingress-cert"})
	if err == nil {
		data, _ := ca["data"].(map[string]any)
		if pem, _ := data["ca-bundle.crt"].(string); pem != "" {
			route.CAData = []byte(pem)
		}
	}
	return append([]domain.MetricsCandidate{m}, others...)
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
	raw, err := metricsGet(ctx, c, m.MetricsTarget, "/api/v1/status/buildinfo", nil)
	if err == nil && json.Unmarshal(raw, &info) == nil && info.Status == "success" {
		m.Reachable, m.Version = true, info.Data.Version
		return
	}
	answered := err == nil
	if answered || domain.StatusOf(err) == 404 {
		raw, err = metricsGet(ctx, c, m.MetricsTarget, "/api/v1/query", map[string]string{"query": "vector(1)"})
		if err == nil && json.Unmarshal(raw, &info) == nil && info.Status == "success" {
			m.Reachable = true
			return
		}
	}
	switch {
	case err == nil, answered && domain.StatusOf(err) == 404:
		m.Message = "it answers, but not with the Prometheus HTTP API"
	case domain.StatusOf(err) == 403 && m.Route != nil:
		m.Message = "you may not query it: OpenShift's querier takes get on prometheuses/api in " + m.Route.Namespace + " (the cluster-monitoring-view role)"
	case domain.StatusOf(err) == 403:
		m.Message = "you may not reach it through the API server: that takes get on services/proxy in " + m.Service.Namespace
	default:
		m.Message = err.Error()
	}
}

// metricsGet GETs path from where a cluster's metrics are: a Service through
// the service proxy, or a Route at its host, as the caller either way.
func metricsGet(ctx context.Context, c ClusterAPI, t domain.MetricsTarget, path string, params map[string]string) ([]byte, error) {
	if t.Route != nil {
		return c.RouteGet(ctx, *t.Route, path, params)
	}
	return c.ProxyGet(ctx, t.Service, path, params)
}

// QueryRange runs a PromQL range query on cluster's Prometheus, as the
// caller: what its `Cluster`'s `spec.metrics` names (never what the request
// names: q.Source is only the name of one of its `sources`), a Service
// through the API server's service proxy or OpenShift's Route to its
// querier. It returns what Prometheus answered, its `data`. The caller needs
// get on the Cluster, and get on `services/proxy` for that Service, or what
// the Route's querier asks (`cluster-monitoring-view`).
func (s *Service) QueryRange(ctx context.Context, cluster string, q domain.RangeQuery) (json.RawMessage, error) {
	obj, err := s.Get(ctx, domain.ObjectRef{TypeRef: idpList(s.Hub(), "clusters").TypeRef, Name: cluster})
	if err != nil {
		return nil, err
	}
	target, err := domain.ClusterMetricsOf(obj, q.Source)
	if err != nil {
		return nil, err
	}
	c, err := s.clusters.Client(ctx, cluster)
	if err != nil {
		return nil, err
	}
	raw, err := metricsGet(ctx, c, target, "/api/v1/query_range", map[string]string{"query": q.Query, "start": q.Start, "end": q.End, "step": q.Step})
	if err != nil {
		return nil, err
	}
	var answer struct {
		Status string          `json:"status"`
		Data   json.RawMessage `json:"data"`
		Error  string          `json:"error"`
	}
	if err := json.Unmarshal(raw, &answer); err != nil {
		return nil, domain.Unavailable("cluster %s: %s doesn't answer with the Prometheus HTTP API", cluster, target)
	}
	if answer.Status != "success" {
		return nil, domain.BadRequest("prometheus: %s", answer.Error)
	}
	return answer.Data, nil
}
