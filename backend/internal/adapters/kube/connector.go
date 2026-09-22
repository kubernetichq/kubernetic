// Package kube reaches the fleet's Kubernetes API servers with client-go.
package kube

import (
	"context"
	"fmt"
	"sync"
	"time"

	"k8s.io/client-go/discovery"
	"k8s.io/client-go/discovery/cached/memory"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/restmapper"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/app"
	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// FieldManager is who the IDP's writes are recorded as in managedFields.
const FieldManager = "kubernetic-idp"

// KubeconfigClusters reaches clusters with the credentials of a kubeconfig: the
// hub through one context, every other cluster through the context named like
// it. Whoever holds the kubeconfig is the caller of every request, so this is
// for running the IDP on your own machine only.
type KubeconfigClusters struct {
	hub        string
	hubContext string
	raw        clientcmdapi.Config
	loading    *clientcmd.ClientConfigLoadingRules

	mu      sync.Mutex
	clients map[string]*Cluster
}

// NewKubeconfigClusters loads the kubeconfig at path (empty: $KUBECONFIG, else
// ~/.kube/config). The hub is reached through hubContext (empty: the current one).
func NewKubeconfigClusters(hub, path, hubContext string) (*KubeconfigClusters, error) {
	loading := clientcmd.NewDefaultClientConfigLoadingRules()
	if path != "" {
		loading.ExplicitPath = path
	}
	raw, err := loading.Load()
	if err != nil {
		return nil, fmt.Errorf("load kubeconfig: %w", err)
	}
	if hubContext == "" {
		hubContext = raw.CurrentContext
	}
	if _, ok := raw.Contexts[hubContext]; !ok {
		return nil, fmt.Errorf("kubeconfig has no context %q for the hub (set kubeconfig.context, or pick one with kubectl config use-context)", hubContext)
	}
	return &KubeconfigClusters{hub: hub, hubContext: hubContext, raw: *raw, loading: loading, clients: map[string]*Cluster{}}, nil
}

var _ app.Clusters = (*KubeconfigClusters)(nil)

func (k *KubeconfigClusters) Hub() string { return k.hub }

// HubContext is the kubeconfig context the hub is reached through.
func (k *KubeconfigClusters) HubContext() string { return k.hubContext }

func (k *KubeconfigClusters) Client(_ context.Context, cluster string) (app.ClusterAPI, error) {
	ctxName := cluster
	if cluster == k.hub {
		ctxName = k.hubContext
	}
	if _, ok := k.raw.Contexts[ctxName]; !ok {
		return nil, domain.Unavailable("cluster %s is unreachable: no kubeconfig context named %q", cluster, ctxName)
	}
	k.mu.Lock()
	defer k.mu.Unlock()
	if c, ok := k.clients[cluster]; ok {
		return c, nil
	}
	cfg, err := clientcmd.NewNonInteractiveClientConfig(k.raw, ctxName, &clientcmd.ConfigOverrides{}, k.loading).ClientConfig()
	if err != nil {
		return nil, domain.Unavailable("cluster %s is unreachable: kubeconfig context %q: %v", cluster, ctxName, err)
	}
	c, err := NewCluster(cluster, cfg)
	if err != nil {
		return nil, domain.Unavailable("cluster %s is unreachable: %v", cluster, err)
	}
	k.clients[cluster] = c
	return c, nil
}

// Cluster is one cluster's API, acting as whoever its rest.Config authenticates.
type Cluster struct {
	name      string
	config    *rest.Config
	dynamic   dynamic.Interface
	typed     kubernetes.Interface
	discovery discovery.CachedDiscoveryInterface
	mapper    *restmapper.DeferredDiscoveryRESTMapper

	discoveredMu sync.Mutex
	discovered   []domain.ResourceType
	discoveredAt time.Time
}

func NewCluster(name string, cfg *rest.Config) (*Cluster, error) {
	cfg = rest.CopyConfig(cfg)
	cfg.UserAgent = FieldManager
	dyn, err := dynamic.NewForConfig(cfg)
	if err != nil {
		return nil, err
	}
	typed, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		return nil, err
	}
	disc := memory.NewMemCacheClient(typed.Discovery())
	return &Cluster{
		name:      name,
		config:    cfg,
		dynamic:   dyn,
		typed:     typed,
		discovery: disc,
		mapper:    restmapper.NewDeferredDiscoveryRESTMapper(disc),
	}, nil
}

func (c *Cluster) Server() string { return c.config.Host }
