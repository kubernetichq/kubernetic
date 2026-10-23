package kube

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"k8s.io/client-go/rest"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// maxRouteAnswer bounds what a Route's answer may be: a range query over
// many series is large, but never this large.
const maxRouteAnswer = 64 << 20

// RouteGet asks a Route's host as the caller: the cluster's credentials
// (its bearer token, exec plugin, or oidc mode's user token), never its TLS
// client certificate nor its API server's CA, which are the API server's.
func (c *Cluster) RouteGet(ctx context.Context, route domain.RouteRef, path string, params map[string]string) ([]byte, error) {
	client, err := c.routeClient(route)
	if err != nil {
		return nil, err
	}
	q := url.Values{}
	for k, v := range params {
		q.Set(k, v)
	}
	u := url.URL{Scheme: "https", Host: route.Host, Path: path, RawQuery: q.Encode()}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, domain.BadRequest("route %s/%s: %v", route.Namespace, route.Name, err)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, domain.Unavailable("cluster %s: route %s/%s (%s) doesn't answer: %v", c.name, route.Namespace, route.Name, route.Host, err)
	}
	defer func() { _ = resp.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxRouteAnswer+1))
	if err != nil {
		return nil, domain.Unavailable("cluster %s: route %s/%s: %v", c.name, route.Namespace, route.Name, err)
	}
	if len(body) > maxRouteAnswer {
		return nil, domain.Unavailable("cluster %s: route %s/%s answered more than %d MiB", c.name, route.Namespace, route.Name, maxRouteAnswer>>20)
	}
	said := strings.TrimSpace(string(body))
	if len(said) > 200 {
		said = said[:200]
	}
	switch s := resp.StatusCode; {
	case s == http.StatusOK:
		return body, nil
	case s == http.StatusUnauthorized:
		return nil, domain.Unauthorized("cluster %s: route %s/%s didn't take your credentials (it takes a bearer token, as `oc login` gives, not a client certificate): %s", c.name, route.Namespace, route.Name, said)
	case s == http.StatusForbidden:
		return nil, domain.Forbidden("%s", said)
	case s == http.StatusNotFound:
		return nil, domain.NotFound("cluster %s: route %s/%s has no %s", c.name, route.Namespace, route.Name, path)
	case s >= 300 && s < 400:
		return nil, domain.Unauthorized("cluster %s: route %s/%s sends you to sign in (%s): it takes a bearer token", c.name, route.Namespace, route.Name, resp.Header.Get("Location"))
	case s == http.StatusBadRequest || s == http.StatusUnprocessableEntity:
		// Prometheus refusing a query: its answer says why.
		return body, nil
	default:
		return nil, domain.Unavailable("cluster %s: route %s/%s answered %d: %s", c.name, route.Namespace, route.Name, s, said)
	}
}

// routeClient is an HTTP client with the cluster's credentials alone,
// trusting the route's CA.
func (c *Cluster) routeClient(route domain.RouteRef) (*http.Client, error) {
	cfg := rest.CopyConfig(c.config)
	cfg.TLSClientConfig = rest.TLSClientConfig{CAData: route.CAData}
	client, err := rest.HTTPClientFor(cfg)
	if err != nil {
		return nil, domain.Unavailable("cluster %s: %v", c.name, fmt.Errorf("a client for route %s/%s: %w", route.Namespace, route.Name, err))
	}
	// A redirect goes elsewhere (oauth-proxy's sign-in): the credentials don't follow.
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return client, nil
}
