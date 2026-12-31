package kube

import (
	"context"
	"encoding/json"
	"slices"
	"strings"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/version"
	"k8s.io/client-go/discovery"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

func (c *Cluster) Probe(ctx context.Context) (domain.ClusterProbe, error) {
	raw, err := c.typed.CoreV1().RESTClient().Get().AbsPath("/version").Do(ctx).Raw()
	if err != nil {
		return domain.ClusterProbe{}, c.toDomain(err)
	}
	var v version.Info
	if err := json.Unmarshal(raw, &v); err != nil {
		return domain.ClusterProbe{}, domain.Unavailable("cluster %s answered /version with %q", c.name, raw)
	}
	p := domain.ClusterProbe{Version: v.GitVersion}

	// Counts are best effort: not being allowed to list is not being unreachable.
	if nodes, err := c.typed.CoreV1().Nodes().List(ctx, metav1.ListOptions{}); err == nil {
		total, notReady := len(nodes.Items), 0
		for _, n := range nodes.Items {
			if !nodeReady(n) {
				notReady++
			}
		}
		p.Nodes, p.NotReadyNodes = &total, &notReady
	} else if !apierrors.IsForbidden(err) {
		return domain.ClusterProbe{}, c.toDomain(err)
	}
	// One item and the count of the rest: the pods themselves aren't needed.
	if pods, err := c.typed.CoreV1().Pods("").List(ctx, metav1.ListOptions{Limit: 1}); err == nil {
		n := len(pods.Items)
		if rest := pods.RemainingItemCount; rest != nil {
			n += int(*rest)
		}
		p.Pods = &n
	} else if !apierrors.IsForbidden(err) {
		return domain.ClusterProbe{}, c.toDomain(err)
	}
	p.ResourceTypes = c.resourceTypes(ctx)
	return p, nil
}

// resourceTypes lists what the cluster serves outside Kubernetes' core
// groups, freshly, so a CRD installed since shows. Nil when discovery fails;
// an aggregated API that is down leaves out its own group only.
func (c *Cluster) resourceTypes(ctx context.Context) []string {
	lists, err := within(ctx, &c.discovering, func() ([]*metav1.APIResourceList, error) {
		c.discovery.Invalidate()
		return c.discovery.ServerPreferredResources()
	})
	if err != nil && !discovery.IsGroupDiscoveryFailedError(err) {
		return nil
	}
	out := []string{}
	for _, l := range lists {
		gv, err := schema.ParseGroupVersion(l.GroupVersion)
		if err != nil || domain.IsCoreGroup(gv.Group) {
			continue
		}
		for _, r := range l.APIResources {
			if !strings.Contains(r.Name, "/") {
				out = append(out, r.Name+"."+gv.Group)
			}
		}
	}
	slices.Sort(out)
	return slices.Compact(out)
}

func nodeReady(n corev1.Node) bool {
	for _, c := range n.Status.Conditions {
		if c.Type == corev1.NodeReady {
			return c.Status == corev1.ConditionTrue
		}
	}
	return false
}

func (c *Cluster) PatchStatus(ctx context.Context, ref domain.ObjectRef, status map[string]any) (domain.Object, error) {
	r, err := c.forRef(ctx, ref)
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(map[string]any{"status": status})
	if err != nil {
		return nil, domain.BadRequest("status is not JSON: %v", err)
	}
	opts := metav1.PatchOptions{FieldManager: FieldManager}
	patched, err := r.Patch(ctx, ref.Name, types.MergePatchType, body, opts, "status")
	// A type without a status subresource keeps status in the object itself.
	if apierrors.IsNotFound(err) {
		patched, err = r.Patch(ctx, ref.Name, types.MergePatchType, body, opts)
	}
	return c.result(patched, err)
}

func (c *Cluster) ProxyGet(ctx context.Context, svc domain.ServiceRef, path string, params map[string]string) ([]byte, error) {
	raw, err := c.typed.CoreV1().Services(svc.Namespace).ProxyGet(svc.Scheme, svc.Name, svc.Port, path, params).DoRaw(ctx)
	if err != nil {
		return nil, c.toDomain(err)
	}
	return raw, nil
}
