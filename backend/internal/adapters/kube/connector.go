// Package kube reaches the fleet's Kubernetes API servers with client-go.
package kube

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"sync"

	"k8s.io/client-go/discovery"
	"k8s.io/client-go/discovery/cached/memory"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/restmapper"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
	"k8s.io/client-go/util/flowcontrol"

	"github.com/kubernetichq/kubernetic/backend/internal/adapters/browser"
	"github.com/kubernetichq/kubernetic/backend/internal/adapters/wsl"
	"github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// FieldManager is who the IDP's writes are recorded as in managedFields.
const FieldManager = "kubernetic"

// KubeconfigClusters reaches clusters with the credentials of a kubeconfig: the
// hub through one context, every other cluster through the context named like
// it. Whoever holds the kubeconfig is the caller of every request, so this is
// for running the IDP on your own machine only.
type KubeconfigClusters struct {
	hub        string
	hubContext string
	loading    kubeconfigLoader
	limits     Limits
	logins     LoginCommands
	// openBrowser opens a sign-in page in the user's browser (see webLogin).
	openBrowser func(string) error
	// loggingIn holds the one login that may run at a time.
	loggingIn chan struct{}
	// changed fires when a cluster is reached anew (see Changed).
	changed chan struct{}

	mu sync.Mutex
	// raw is the kubeconfig as last read (see Reload).
	raw clientcmdapi.Config
	// pending is a change read once, which the next read must agree on.
	pending *clientcmdapi.Config
	clients map[string]*Cluster
}

// NewKubeconfigClusters loads the kubeconfig at path (empty: $KUBECONFIG, else
// ~/.kube/config), and distro's (nil: none) after it. The hub is reached through hubContext (empty: the current
// one). Each cluster gets its own requests budget of limits. Login renews an
// expired login with the command logins has for its credential plugin.
func NewKubeconfigClusters(hub, path string, distro *wsl.Distro, hubContext string, limits Limits, logins LoginCommands) (*KubeconfigClusters, error) {
	k, err := NewKubeconfigContexts(path, distro, limits, logins)
	if err != nil {
		return nil, err
	}
	if hubContext == "" {
		hubContext = k.raw.CurrentContext
	}
	if _, ok := k.raw.Contexts[hubContext]; !ok {
		return nil, fmt.Errorf("kubeconfig has no context %q for the hub (set kubeconfig.context, or pick one with kubectl config use-context)", hubContext)
	}
	k.hub, k.hubContext = hub, hubContext
	return k, nil
}

// NewKubeconfigContexts loads the kubeconfig at path as NewKubeconfigClusters
// does, with no hub: every context is the cluster of its name, and nothing
// else is a cluster. For the IDP run locally, which keeps its own objects on
// this machine rather than on one of the clusters.
func NewKubeconfigContexts(path string, distro *wsl.Distro, limits Limits, logins LoginCommands) (*KubeconfigClusters, error) {
	rules := clientcmd.NewDefaultClientConfigLoadingRules()
	if path != "" {
		rules.ExplicitPath = path
	}
	loading := kubeconfigLoader{rules: rules, wsl: distro}
	raw, err := loading.Load()
	if err != nil {
		return nil, fmt.Errorf("load kubeconfig: %w", err)
	}
	return &KubeconfigClusters{raw: *raw, loading: loading, limits: limits,
		logins: logins, openBrowser: browser.Open, loggingIn: make(chan struct{}, 1), changed: make(chan struct{}, 1),
		clients: map[string]*Cluster{}}, nil
}

// Reload reads the kubeconfig again, and tells whether it changed. A change
// counts once two reads in a row agree on it, so a file read while it is
// being written (kubectl rewrites it in place) is never taken for one. A
// cluster whose context, cluster or user changed is reached anew on its next
// request; the others keep their clients, and what they discovered. When it
// fails, the kubeconfig read before stays.
func (k *KubeconfigClusters) Reload() (bool, error) {
	raw, err := k.loading.Load()
	if err != nil {
		return false, fmt.Errorf("load kubeconfig: %w", err)
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	switch {
	case reflect.DeepEqual(*raw, k.raw):
		k.pending = nil
		return false, nil
	case k.pending == nil || !reflect.DeepEqual(*raw, *k.pending):
		k.pending = raw
		return false, nil
	}
	for cluster, c := range k.clients {
		if !sameContext(k.raw, *raw, k.contextOf(cluster)) {
			delete(k.clients, cluster)
			c.retire()
			slog.Info("kubeconfig: cluster reached anew, its watches restart", "cluster", cluster)
		}
	}
	k.raw, k.pending = *raw, nil
	k.notify()
	return true, nil
}

var _ app.Changes = (*KubeconfigClusters)(nil)

// Changed fires once a cluster is reached with other credentials than
// before: the kubeconfig changed, or a sign-in renewed a login.
func (k *KubeconfigClusters) Changed() <-chan struct{} { return k.changed }

func (k *KubeconfigClusters) notify() {
	select {
	case k.changed <- struct{}{}:
	default:
	}
}

// sameContext tells whether a and b reach the context name alike: the same
// context, cluster and user.
func sameContext(a, b clientcmdapi.Config, name string) bool {
	ca, cb := a.Contexts[name], b.Contexts[name]
	if ca == nil || cb == nil {
		return false
	}
	return reflect.DeepEqual(ca, cb) &&
		reflect.DeepEqual(a.Clusters[ca.Cluster], b.Clusters[cb.Cluster]) &&
		reflect.DeepEqual(a.AuthInfos[ca.AuthInfo], b.AuthInfos[cb.AuthInfo])
}

// CurrentContext is the kubeconfig's current context, if it names one it has.
func (k *KubeconfigClusters) CurrentContext() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	if _, ok := k.raw.Contexts[k.raw.CurrentContext]; !ok {
		return ""
	}
	return k.raw.CurrentContext
}

var _ app.Clusters = (*KubeconfigClusters)(nil)

func (k *KubeconfigClusters) Hub() string { return k.hub }

// HubContext is the kubeconfig context the hub is reached through.
func (k *KubeconfigClusters) HubContext() string { return k.hubContext }

// contextOf is the kubeconfig context cluster is reached through.
func (k *KubeconfigClusters) contextOf(cluster string) string {
	if k.hubContext != "" && cluster == k.hub {
		return k.hubContext
	}
	return cluster
}

var _ app.Contexts = (*KubeconfigClusters)(nil)

func (k *KubeconfigClusters) Contexts() []domain.ClusterCandidate {
	k.mu.Lock()
	defer k.mu.Unlock()
	out := []domain.ClusterCandidate{}
	for name, c := range k.raw.Contexts {
		if name == k.hubContext {
			continue
		}
		var server string
		if cl, ok := k.raw.Clusters[c.Cluster]; ok {
			server = cl.Server
		}
		out = append(out, domain.ClusterCandidate{Name: name, Server: server, Provider: domain.GuessProvider(server)})
	}
	slices.SortFunc(out, func(a, b domain.ClusterCandidate) int { return strings.Compare(a.Name, b.Name) })
	return out
}

func (k *KubeconfigClusters) Client(_ context.Context, cluster string) (app.ClusterAPI, error) {
	ctxName := k.contextOf(cluster)
	k.mu.Lock()
	defer k.mu.Unlock()
	kctx, ok := k.raw.Contexts[ctxName]
	if !ok {
		return nil, domain.Unavailable("cluster %s is unreachable: no kubeconfig context named %q", cluster, ctxName)
	}
	if c, ok := k.clients[cluster]; ok {
		return c, nil
	}
	cfg, err := clientcmd.NewNonInteractiveClientConfig(k.loading.forClient(k.raw, ctxName), ctxName, &clientcmd.ConfigOverrides{}, k.loading.rules).ClientConfig()
	if err != nil {
		return nil, domain.Unavailable("cluster %s is unreachable: kubeconfig context %q: %v", cluster, ctxName, err)
	}
	if user := k.raw.AuthInfos[kctx.AuthInfo]; user != nil {
		if err := useAuthProvider(cfg, kctx.AuthInfo, user.LocationOfOrigin); err != nil {
			return nil, domain.Unavailable("cluster %s is unreachable: %v", cluster, err)
		}
	}
	c, err := NewCluster(cluster, cfg, k.limits)
	if err != nil {
		return nil, domain.Unavailable("cluster %s is unreachable: %v", cluster, err)
	}
	if tokenUser(k.raw.AuthInfos[kctx.AuthInfo]) {
		c.oauth = &openShiftOAuth{}
	}
	k.clients[cluster] = c
	return c, nil
}

// Cluster is one cluster's API, acting as whoever its rest.Config authenticates.
type Cluster struct {
	name    string
	config  *rest.Config
	dynamic dynamic.Interface
	// tables is dynamic asking for Tables (see tableTransport): what lists and
	// watches go through. Nil in tests, which use dynamic.
	tables dynamic.Interface
	// partial is tables with rows of metadata alone: what metadata-only
	// lists, watches and gets go through. Nil in tests too.
	partial   dynamic.Interface
	typed     kubernetes.Interface
	discovery discovery.CachedDiscoveryInterface
	mapper    *restmapper.DeferredDiscoveryRESTMapper
	// discovering and resolving are whose turn it is to use discovery and
	// mapper, which take no context (see within).
	discovering, resolving turn
	// oauth is set for a cluster reached with a token, which OpenShift's
	// OAuth server may renew (see webLogin).
	oauth *openShiftOAuth
	// retired is closed once the cluster is reached anew, with other
	// credentials: its watches end, to be watched again with those.
	retired    chan struct{}
	retireOnce sync.Once
}

// retire ends what still runs on c's credentials: its watches.
func (c *Cluster) retire() {
	c.retireOnce.Do(func() {
		if c.retired != nil {
			close(c.retired)
		}
	})
}

// Limits bounds the requests to one cluster's API server.
type Limits struct {
	QPS   float32
	Burst int
}

func NewCluster(name string, cfg *rest.Config, limits Limits) (*Cluster, error) {
	cfg = rest.CopyConfig(cfg)
	cfg.UserAgent = FieldManager
	// One bucket for the dynamic, typed and discovery clients alike, rather than
	// a hidden 5/s bucket each.
	cfg.QPS, cfg.Burst = limits.QPS, limits.Burst
	cfg.RateLimiter = flowcontrol.NewTokenBucketRateLimiter(limits.QPS, limits.Burst)
	dyn, err := dynamic.NewForConfig(cfg)
	if err != nil {
		return nil, err
	}
	tableClient := func(include string) (dynamic.Interface, error) {
		tcfg := rest.CopyConfig(cfg)
		tcfg.Wrap(func(rt http.RoundTripper) http.RoundTripper { return tableTransport{rt, include} })
		return dynamic.NewForConfig(tcfg)
	}
	tables, err := tableClient("Object")
	if err != nil {
		return nil, err
	}
	partial, err := tableClient("Metadata")
	if err != nil {
		return nil, err
	}
	typed, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		return nil, err
	}
	// Its own client: the typed one's discovery has no timeout.
	dcfg := rest.CopyConfig(cfg)
	dcfg.Timeout = discoveryTimeout
	asks, err := discovery.NewDiscoveryClientForConfig(dcfg)
	if err != nil {
		return nil, err
	}
	disc := memory.NewMemCacheClient(asks)
	return &Cluster{
		retired:   make(chan struct{}),
		name:      name,
		config:    cfg,
		dynamic:   dyn,
		tables:    tables,
		partial:   partial,
		typed:     typed,
		discovery: disc,
		mapper:    restmapper.NewDeferredDiscoveryRESTMapper(disc),
	}, nil
}

// tabled is the client lists and watches go through, and metadata-only gets.
func (c *Cluster) tabled(metadataOnly bool) dynamic.Interface {
	if metadataOnly && c.partial != nil {
		return c.partial
	}
	if !metadataOnly && c.tables != nil {
		return c.tables
	}
	return c.dynamic
}

func (c *Cluster) Server() string { return c.config.Host }
