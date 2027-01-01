package kube

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	authnv1 "k8s.io/api/authentication/v1"
	authzv1 "k8s.io/api/authorization/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/fields"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	utiljson "k8s.io/apimachinery/pkg/util/json"
	"k8s.io/apimachinery/pkg/util/wait"
	"k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/dynamic"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

var crdGVR = schema.GroupVersionResource{Group: "apiextensions.k8s.io", Version: "v1", Resource: "customresourcedefinitions"}

func (c *Cluster) WhoAmI(ctx context.Context) (domain.User, error) {
	r, err := c.typed.AuthenticationV1().SelfSubjectReviews().Create(ctx, &authnv1.SelfSubjectReview{}, metav1.CreateOptions{})
	if err != nil {
		return domain.User{}, c.toDomain(err)
	}
	u := r.Status.UserInfo
	user := domain.User{Username: u.Username, DisplayName: u.Username, Groups: u.Groups}
	if user.Groups == nil {
		user.Groups = []string{}
	}
	if strings.Contains(u.Username, "@") {
		user.Email = u.Username
		user.DisplayName = u.Username[:strings.IndexByte(u.Username, '@')]
	}
	return user, nil
}

func (c *Cluster) CanI(ctx context.Context, verb string, ref domain.ObjectRef, subresource string) (bool, error) {
	r, err := c.typed.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, &authzv1.SelfSubjectAccessReview{
		Spec: authzv1.SelfSubjectAccessReviewSpec{ResourceAttributes: &authzv1.ResourceAttributes{
			Namespace: ref.Namespace, Verb: verb, Group: ref.Group, Version: ref.Version,
			Resource: ref.Resource, Subresource: subresource, Name: ref.Name,
		}},
	}, metav1.CreateOptions{})
	if err != nil {
		return false, c.toDomain(err)
	}
	return r.Status.Allowed, nil
}

// Discovery lists the types the cluster serves at their preferred version,
// with printer columns from their CRDs when the caller may read those. It asks
// the cluster every time: the UI caches the answer, per user.
func (c *Cluster) Discovery(ctx context.Context) ([]domain.ResourceType, error) {
	lists, err := within(ctx, &c.discovering, func() ([]*metav1.APIResourceList, error) {
		c.discovery.Invalidate()
		c.mapper.Reset()
		return c.discovery.ServerPreferredResources()
	})
	// An aggregated API that is down fails its own group only.
	if err != nil && !discovery.IsGroupDiscoveryFailedError(err) {
		return nil, c.toDomain(err)
	}
	crds := c.crdColumns(ctx)
	out := []domain.ResourceType{}
	for _, l := range lists {
		gv, err := schema.ParseGroupVersion(l.GroupVersion)
		if err != nil {
			continue
		}
		for _, r := range l.APIResources {
			if strings.Contains(r.Name, "/") || !contains(r.Verbs, "list") {
				continue
			}
			key := r.Name + "." + gv.Group
			cols, isCRD := crds[key]
			if crds == nil {
				isCRD = strings.Contains(gv.Group, ".") && !strings.HasSuffix(gv.Group, ".k8s.io")
			}
			out = append(out, domain.ResourceType{
				Group: gv.Group, Version: gv.Version, Resource: r.Name, Kind: r.Kind,
				Namespaced: r.Namespaced, ShortNames: r.ShortNames, Categories: r.Categories,
				PrinterColumns: cols, Builtin: !isCRD,
			})
		}
	}
	return out, nil
}

// crdColumns maps "<plural>.<group>" of every CRD to its printer columns. Nil
// when CRDs can't be read, and the caller has to guess which types are built in.
// CRDs with their schemas run to megabytes on a busy cluster, so they come from
// the API server's watch cache (resourceVersion 0) rather than etcd.
func (c *Cluster) crdColumns(ctx context.Context) map[string][]domain.PrinterColumn {
	list, err := c.dynamic.Resource(crdGVR).List(ctx, metav1.ListOptions{ResourceVersion: "0"})
	if err != nil {
		return nil
	}
	out := map[string][]domain.PrinterColumn{}
	for _, crd := range list.Items {
		var spec struct {
			Versions []struct {
				Name    string                 `json:"name"`
				Storage bool                   `json:"storage"`
				Columns []domain.PrinterColumn `json:"additionalPrinterColumns"`
			} `json:"versions"`
		}
		raw, _ := json.Marshal(crd.Object["spec"])
		if json.Unmarshal(raw, &spec) != nil {
			continue
		}
		var cols []domain.PrinterColumn
		for _, v := range spec.Versions {
			if v.Storage || cols == nil {
				cols = v.Columns
			}
		}
		out[crd.GetName()] = cols
	}
	return out
}

// resolve runs find, which asks the mapper, refreshing discovery once in case
// the type was just installed.
func (c *Cluster) resolve(ctx context.Context, find func() (*meta.RESTMapping, error)) (*meta.RESTMapping, error) {
	return within(ctx, &c.resolving, func() (*meta.RESTMapping, error) {
		m, err := find()
		if err != nil && meta.IsNoMatchError(err) {
			c.mapper.Reset()
			m, err = find()
		}
		return m, err
	})
}

// mapping resolves a type. One the cluster serves, but not at the version
// asked, is answered at the version it prefers: a Page names one version for a
// fleet whose clusters don't all run the same release of what serves the type
// (Flux's Alerts are v1beta3 before 2.10 and v1 since).
func (c *Cluster) mapping(ctx context.Context, gvr schema.GroupVersionResource) (*meta.RESTMapping, error) {
	m, err := c.resolve(ctx, func() (*meta.RESTMapping, error) {
		gvk, err := c.mapper.KindFor(gvr)
		if err != nil && meta.IsNoMatchError(err) && gvr.Version != "" {
			gvk, err = c.mapper.KindFor(schema.GroupVersionResource{Group: gvr.Group, Resource: gvr.Resource})
			// With no version, a group matches as a prefix too (`image` for image.toolkit.fluxcd.io): only the one asked.
			if err == nil && gvk.Group != gvr.Group {
				return nil, &meta.NoResourceMatchError{PartialResource: gvr}
			}
		}
		if err != nil {
			return nil, err
		}
		return c.mapper.RESTMapping(gvk.GroupKind(), gvk.Version)
	})
	if err != nil {
		if meta.IsNoMatchError(err) {
			what := gvr.Resource
			if gvr.Group != "" {
				what += "." + gvr.Group
			}
			return nil, domain.NotFound(`the server doesn't have a resource type "%s" in cluster %s`, what, c.name)
		}
		return nil, c.toDomain(err)
	}
	return m, nil
}

func (c *Cluster) mappingForKind(ctx context.Context, apiVersion, kind string) (*meta.RESTMapping, error) {
	gv, err := schema.ParseGroupVersion(apiVersion)
	if err != nil || kind == "" {
		return nil, domain.Invalid("object is invalid: apiVersion and kind are required")
	}
	gk := schema.GroupKind{Group: gv.Group, Kind: kind}
	m, err := c.resolve(ctx, func() (*meta.RESTMapping, error) { return c.mapper.RESTMapping(gk, gv.Version) })
	if err != nil {
		if meta.IsNoMatchError(err) {
			// A 404, as for a type the cluster doesn't serve when named by resource.
			return nil, domain.NotFound(`no matches for kind "%s" in version "%s" in cluster %s`, kind, apiVersion, c.name)
		}
		return nil, c.toDomain(err)
	}
	return m, nil
}

func (c *Cluster) resource(m *meta.RESTMapping, namespace string) dynamic.ResourceInterface {
	return resourceOf(c.dynamic, m, namespace)
}

func resourceOf(d dynamic.Interface, m *meta.RESTMapping, namespace string) dynamic.ResourceInterface {
	r := d.Resource(m.Resource)
	if m.Scope.Name() == meta.RESTScopeNameNamespace && namespace != "" {
		return r.Namespace(namespace)
	}
	return r
}

func (c *Cluster) forRef(ctx context.Context, ref domain.ObjectRef) (dynamic.ResourceInterface, error) {
	m, err := c.mapping(ctx, gvrOf(ref.TypeRef))
	if err != nil {
		return nil, err
	}
	return c.resource(m, ref.Namespace), nil
}

// forObject resolves where obj goes, defaulting a namespaced object's namespace to "default".
func (c *Cluster) forObject(ctx context.Context, obj domain.Object) (dynamic.ResourceInterface, *unstructured.Unstructured, error) {
	m, err := c.mappingForKind(ctx, obj.APIVersion(), obj.Kind())
	if err != nil {
		return nil, nil, err
	}
	normal, err := normalize(obj)
	if err != nil {
		return nil, nil, err
	}
	u := &unstructured.Unstructured{Object: normal}
	if m.Scope.Name() == meta.RESTScopeNameNamespace {
		if u.GetNamespace() == "" {
			u.SetNamespace("default")
		}
	} else {
		u.SetNamespace("")
	}
	return c.resource(m, u.GetNamespace()), u, nil
}

func (c *Cluster) List(ctx context.Context, q domain.ListQuery) (domain.ObjectList, error) {
	m, err := c.mapping(ctx, gvrOf(q.TypeRef))
	if err != nil {
		return domain.ObjectList{}, err
	}
	opts := metav1.ListOptions{LabelSelector: q.LabelSelector}
	if q.Name != "" {
		opts.FieldSelector = fields.OneTermEqualSelector("metadata.name", q.Name).String()
	}
	keep := keeper(m, q.MetadataOnly)
	list, err := resourceOf(c.tabled(q.MetadataOnly), m, q.Namespace).List(ctx, opts)
	if err != nil {
		return domain.ObjectList{}, c.toDomain(err)
	}
	if t, ok := tableOf(list.Object, q.MetadataOnly); ok {
		return domain.ObjectList{Items: t.objects(t.Columns, keep), Columns: t.Columns, ResourceVersion: list.GetResourceVersion()}, nil
	}
	if list.GetKind() == "Table" {
		// A table whose rows left their objects out: the list, plainly.
		if list, err = c.resource(m, q.Namespace).List(ctx, opts); err != nil {
			return domain.ObjectList{}, c.toDomain(err)
		}
	}
	out := make([]domain.Object, 0, len(list.Items))
	for i := range list.Items {
		out = append(out, keep(&list.Items[i]))
	}
	return domain.ObjectList{Items: out, ResourceVersion: list.GetResourceVersion()}, nil
}

func (c *Cluster) Watch(ctx context.Context, q domain.ListQuery, name, resourceVersion string, fn func(domain.WatchEvent)) error {
	m, err := c.mapping(ctx, gvrOf(q.TypeRef))
	if err != nil {
		return err
	}
	opts := metav1.ListOptions{LabelSelector: q.LabelSelector, ResourceVersion: resourceVersion, AllowWatchBookmarks: true}
	if name != "" {
		opts.FieldSelector = fields.OneTermEqualSelector("metadata.name", name).String()
	}
	// One object is watched for itself, not for its row in a table, unless
	// all it may be is its metadata and its row's cells.
	if name != "" && !q.MetadataOnly {
		return c.watch(ctx, c.dynamic, m, q.Namespace, opts, false, fn)
	}
	return c.watch(ctx, c.tabled(q.MetadataOnly), m, q.Namespace, opts, q.MetadataOnly, fn)
}

func (c *Cluster) watch(ctx context.Context, client dynamic.Interface, m *meta.RESTMapping, namespace string, opts metav1.ListOptions, metadataOnly bool, fn func(domain.WatchEvent)) error {
	w, err := resourceOf(client, m, namespace).Watch(ctx, opts)
	if err != nil {
		return c.toDomain(err)
	}
	defer w.Stop()
	keep := keeper(m, metadataOnly)
	// The columns of the table the events are rows of: only the first event names them.
	var cols []domain.TableColumn
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-c.retired:
			// Reached anew: its caller watches again, on what reaches it now.
			return nil
		case ev, ok := <-w.ResultChan():
			if !ok {
				return nil
			}
			if ev.Type == watch.Error {
				return c.toDomain(apierrors.FromObject(ev.Object))
			}
			u, ok := ev.Object.(*unstructured.Unstructured)
			if !ok {
				continue
			}
			if u.GetKind() == "Table" {
				t, ok := tableOf(u.Object, metadataOnly)
				if !ok {
					// Rows without their objects: the watch, plainly.
					w.Stop()
					return c.watch(ctx, c.dynamic, m, namespace, opts, metadataOnly, fn)
				}
				if len(t.Columns) > 0 {
					cols = t.Columns
				}
				if ev.Type == watch.Bookmark {
					rv := u.GetResourceVersion()
					if rv == "" && len(t.Rows) > 0 {
						rv = (&unstructured.Unstructured{Object: t.Rows[0].Object}).GetResourceVersion()
					}
					fn(domain.WatchEvent{Type: domain.Bookmark, ResourceVersion: rv})
					continue
				}
				for _, o := range t.objects(cols, keep) {
					fn(domain.WatchEvent{Type: string(ev.Type), Object: o})
				}
				continue
			}
			if ev.Type == watch.Bookmark {
				fn(domain.WatchEvent{Type: domain.Bookmark, ResourceVersion: u.GetResourceVersion()})
				continue
			}
			fn(domain.WatchEvent{Type: string(ev.Type), Object: keep(u)})
		}
	}
}

// keeper turns what the API server sent into objects: whole, or cut to their
// metadata when that is all that was asked.
func keeper(m *meta.RESTMapping, metadataOnly bool) func(*unstructured.Unstructured) domain.Object {
	if metadataOnly {
		return func(u *unstructured.Unstructured) domain.Object { return toObject(stripped(u, m)) }
	}
	return func(u *unstructured.Unstructured) domain.Object { return toObject(withKind(u, m)) }
}

// withKind fills in the kind the API server leaves out of list items.
func withKind(u *unstructured.Unstructured, m *meta.RESTMapping) *unstructured.Unstructured {
	if u.GetKind() == "" {
		u.SetAPIVersion(m.GroupVersionKind.GroupVersion().String())
		u.SetKind(m.GroupVersionKind.Kind)
	}
	return u
}

func (c *Cluster) Get(ctx context.Context, ref domain.ObjectRef) (domain.Object, error) {
	if ref.MetadataOnly {
		return c.getMetadata(ctx, ref)
	}
	r, err := c.forRef(ctx, ref)
	if err != nil {
		return nil, err
	}
	return c.result(r.Get(ctx, ref.Name, metav1.GetOptions{}))
}

// getMetadata gets the object's row of its type's table: its metadata and
// its cells, as a metadata-only list has it.
func (c *Cluster) getMetadata(ctx context.Context, ref domain.ObjectRef) (domain.Object, error) {
	m, err := c.mapping(ctx, gvrOf(ref.TypeRef))
	if err != nil {
		return nil, err
	}
	u, err := resourceOf(c.tabled(true), m, ref.Namespace).Get(ctx, ref.Name, metav1.GetOptions{})
	if err != nil {
		return nil, c.toDomain(err)
	}
	if t, ok := tableOf(u.Object, true); ok && len(t.Rows) == 1 {
		return t.objects(t.Columns, keeper(m, true))[0], nil
	}
	return keeper(m, true)(u), nil
}

// named refuses an object without a name, where the API server needs one to find it.
func named(u *unstructured.Unstructured) error {
	if u.GetName() == "" {
		return domain.Invalid("%s is invalid: metadata.name: Required value: name is required", u.GetKind())
	}
	return nil
}

// Create leaves a name to the API server when obj has none: its generateName
// plus a suffix, the prefix being its kind ("xcluster-") when it has neither.
func (c *Cluster) Create(ctx context.Context, obj domain.Object) (domain.Object, error) {
	r, u, err := c.forObject(ctx, obj)
	if err != nil {
		return nil, err
	}
	if u.GetName() == "" && u.GetGenerateName() == "" {
		u.SetGenerateName(strings.ToLower(u.GetKind()) + "-")
	}
	return c.result(r.Create(ctx, u, metav1.CreateOptions{FieldManager: FieldManager}))
}

func (c *Cluster) Update(ctx context.Context, obj domain.Object) (domain.Object, error) {
	r, u, err := c.forObject(ctx, obj)
	if err != nil {
		return nil, err
	}
	if err := named(u); err != nil {
		return nil, err
	}
	return c.result(r.Update(ctx, u, metav1.UpdateOptions{FieldManager: FieldManager}))
}

func (c *Cluster) Apply(ctx context.Context, obj domain.Object) (domain.Object, error) {
	r, u, err := c.forObject(ctx, obj)
	if err != nil {
		return nil, err
	}
	if err := named(u); err != nil {
		return nil, err
	}
	return c.result(r.Apply(ctx, u.GetName(), u, metav1.ApplyOptions{FieldManager: FieldManager, Force: true}))
}

func (c *Cluster) Patch(ctx context.Context, ref domain.ObjectRef, patch map[string]any) (domain.Object, error) {
	r, err := c.forRef(ctx, ref)
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(patch)
	if err != nil {
		return nil, domain.BadRequest("patch is not JSON: %v", err)
	}
	return c.result(r.Patch(ctx, ref.Name, types.MergePatchType, body, metav1.PatchOptions{FieldManager: FieldManager}))
}

func (c *Cluster) Delete(ctx context.Context, ref domain.ObjectRef) error {
	r, err := c.forRef(ctx, ref)
	if err != nil {
		return err
	}
	return c.toDomain(r.Delete(ctx, ref.Name, metav1.DeleteOptions{}))
}

func (c *Cluster) WaitEstablished(ctx context.Context, name string) error {
	err := wait.PollUntilContextTimeout(ctx, 500*time.Millisecond, time.Minute, true, func(ctx context.Context) (bool, error) {
		crd, err := c.dynamic.Resource(crdGVR).Get(ctx, name, metav1.GetOptions{})
		if err != nil {
			return false, c.toDomain(err)
		}
		conds, _, _ := unstructured.NestedSlice(crd.Object, "status", "conditions")
		for _, cond := range conds {
			m, _ := cond.(map[string]any)
			if m["type"] == "Established" && m["status"] == "True" {
				return true, nil
			}
		}
		return false, nil
	})
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return domain.Unavailable("CustomResourceDefinition %s is not established after a minute", name)
		}
		return err
	}
	_, err = within(ctx, &c.resolving, func() (struct{}, error) {
		c.mapper.Reset()
		return struct{}{}, nil
	})
	return c.toDomain(err)
}

func (c *Cluster) result(u *unstructured.Unstructured, err error) (domain.Object, error) {
	if err != nil {
		return nil, c.toDomain(err)
	}
	return toObject(u), nil
}

// toObject hands an object over without managedFields, which kubectl hides too.
func toObject(u *unstructured.Unstructured) domain.Object {
	unstructured.RemoveNestedField(u.Object, "metadata", "managedFields")
	return domain.Object(u.Object)
}

// normalize turns an object from JSON or YAML decoding into what unstructured
// expects: int64 and float64 numbers, map[string]any, []any.
func normalize(obj domain.Object) (map[string]any, error) {
	raw, err := json.Marshal(obj)
	if err != nil {
		return nil, domain.BadRequest("object is not JSON: %v", err)
	}
	var out map[string]any
	if err := utiljson.Unmarshal(raw, &out); err != nil {
		return nil, domain.BadRequest("object is not JSON: %v", err)
	}
	return out, nil
}

func gvrOf(t domain.TypeRef) schema.GroupVersionResource {
	return schema.GroupVersionResource{Group: t.Group, Version: t.Version, Resource: t.Resource}
}

func contains(s []string, v string) bool {
	for _, x := range s {
		if x == v {
			return true
		}
	}
	return false
}
