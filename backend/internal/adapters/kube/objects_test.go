package kube

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	authnv1 "k8s.io/api/authentication/v1"
	authzv1 "k8s.io/api/authorization/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/discovery/cached/memory"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	kubefake "k8s.io/client-go/kubernetes/fake"
	"k8s.io/client-go/restmapper"
	ktesting "k8s.io/client-go/testing"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// objectsTestCluster builds a Cluster whose typed client serves the given API
// resources, and whose dynamic client serves deployments and CRDs, seeded
// with objs.
func objectsTestCluster(t *testing.T, resources []*metav1.APIResourceList, objs ...runtime.Object) (*Cluster, *kubefake.Clientset, *dynamicfake.FakeDynamicClient) {
	t.Helper()
	typed := kubefake.NewSimpleClientset()
	typed.Resources = resources
	disc := memory.NewMemCacheClient(typed.Discovery())
	listKinds := map[schema.GroupVersionResource]string{
		deploymentsGVR: "DeploymentList",
		crdGVR:         "CustomResourceDefinitionList",
	}
	dyn := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), listKinds, objs...)
	c := &Cluster{name: "test", dynamic: dyn, typed: typed, discovery: disc, mapper: restmapper.NewDeferredDiscoveryRESTMapper(disc)}
	return c, typed, dyn
}

func deploymentsResources() []*metav1.APIResourceList {
	return []*metav1.APIResourceList{{GroupVersion: "apps/v1", APIResources: []metav1.APIResource{
		{Name: "deployments", Kind: "Deployment", Namespaced: true, Verbs: []string{"get", "list", "watch", "create", "update", "patch", "delete"}},
	}}}
}

func TestWhoAmI(t *testing.T) {
	tests := []struct {
		name     string
		username string
		groups   []string
		wantUser domain.User
	}{
		{"plain username, no groups", "dana", nil, domain.User{Username: "dana", DisplayName: "dana", Groups: []string{}}},
		{"email username splits display name", "dana@example.com", []string{"platform-admins"}, domain.User{Username: "dana@example.com", DisplayName: "dana", Email: "dana@example.com", Groups: []string{"platform-admins"}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c, typed, _ := objectsTestCluster(t, nil)
			typed.PrependReactor("create", "selfsubjectreviews", func(ktesting.Action) (bool, runtime.Object, error) {
				return true, &authnv1.SelfSubjectReview{Status: authnv1.SelfSubjectReviewStatus{UserInfo: authnv1.UserInfo{Username: tt.username, Groups: tt.groups}}}, nil
			})
			got, err := c.WhoAmI(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			if got.Username != tt.wantUser.Username || got.DisplayName != tt.wantUser.DisplayName || got.Email != tt.wantUser.Email || len(got.Groups) != len(tt.wantUser.Groups) {
				t.Fatalf("got %+v, want %+v", got, tt.wantUser)
			}
		})
	}
}

func TestWhoAmIFailsWithTheClusterError(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	typed.PrependReactor("create", "selfsubjectreviews", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewUnauthorized("token expired")
	})
	_, err := c.WhoAmI(context.Background())
	if domain.StatusOf(err) != 401 {
		t.Fatalf("got %v", err)
	}
}

func TestCanI(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	var seen *authzv1.SelfSubjectAccessReview
	typed.PrependReactor("create", "selfsubjectaccessreviews", func(a ktesting.Action) (bool, runtime.Object, error) {
		seen = a.(ktesting.CreateAction).GetObject().(*authzv1.SelfSubjectAccessReview)
		return true, &authzv1.SelfSubjectAccessReview{Status: authzv1.SubjectAccessReviewStatus{Allowed: true}}, nil
	})
	ref := domain.ObjectRef{TypeRef: domain.TypeRef{Group: "apps", Version: "v1", Resource: "deployments"}, Namespace: "prod", Name: "web"}
	allowed, err := c.CanI(context.Background(), "update", ref, "scale")
	if err != nil {
		t.Fatal(err)
	}
	if !allowed {
		t.Fatalf("got allowed=false")
	}
	ra := seen.Spec.ResourceAttributes
	if ra.Namespace != "prod" || ra.Verb != "update" || ra.Group != "apps" || ra.Version != "v1" || ra.Resource != "deployments" || ra.Subresource != "scale" || ra.Name != "web" {
		t.Fatalf("got %+v", ra)
	}
}

func TestCanIDenied(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	typed.PrependReactor("create", "selfsubjectaccessreviews", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, &authzv1.SelfSubjectAccessReview{Status: authzv1.SubjectAccessReviewStatus{Allowed: false}}, nil
	})
	allowed, err := c.CanI(context.Background(), "delete", domain.ObjectRef{}, "")
	if err != nil {
		t.Fatal(err)
	}
	if allowed {
		t.Fatalf("got allowed=true")
	}
}

func crd(name, group, version string, storage bool, columns ...map[string]any) *unstructured.Unstructured {
	cols := make([]any, len(columns))
	for i, c := range columns {
		cols[i] = c
	}
	return &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "apiextensions.k8s.io/v1", "kind": "CustomResourceDefinition",
		"metadata": map[string]any{"name": name},
		"spec": map[string]any{
			"group": group,
			"versions": []any{
				map[string]any{"name": version, "storage": storage, "additionalPrinterColumns": cols},
			},
		},
	}}
}

func TestDiscoveryMarksBuiltinsAndCRDs(t *testing.T) {
	resources := []*metav1.APIResourceList{
		{GroupVersion: "v1", APIResources: []metav1.APIResource{
			{Name: "pods", Kind: "Pod", Namespaced: true, Verbs: []string{"get", "list"}},
			{Name: "pods/log", Kind: "Pod", Namespaced: true, Verbs: []string{"get", "list"}},
			{Name: "componentstatuses", Kind: "ComponentStatus", Verbs: []string{"get"}}, // no "list": skipped
		}},
		{GroupVersion: "argoproj.io/v1alpha1", APIResources: []metav1.APIResource{
			{Name: "applications", Kind: "Application", Namespaced: true, Verbs: []string{"list"}, ShortNames: []string{"app"}},
		}},
	}
	applicationsCRD := crd("applications.argoproj.io", "argoproj.io", "v1alpha1", true,
		map[string]any{"name": "Health", "type": "string", "jsonPath": ".status.health"})
	c, _, _ := objectsTestCluster(t, resources, applicationsCRD)

	got, err := c.Discovery(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	byResource := map[string]domain.ResourceType{}
	for _, rt := range got {
		byResource[rt.Resource+"."+rt.Group] = rt
	}
	if len(got) != 2 {
		t.Fatalf("got %d resource types, want 2 (pods/log and the get-only type must be skipped): %+v", len(got), got)
	}
	pods, ok := byResource["pods."]
	if !ok || !pods.Builtin {
		t.Fatalf("pods: got %+v, want a builtin type", pods)
	}
	apps, ok := byResource["applications.argoproj.io"]
	if !ok || apps.Builtin {
		t.Fatalf("applications.argoproj.io: got %+v, want a non-builtin (CRD) type", apps)
	}
	if len(apps.PrinterColumns) != 1 || apps.PrinterColumns[0].Name != "Health" {
		t.Fatalf("applications printer columns = %+v", apps.PrinterColumns)
	}
	if len(apps.ShortNames) != 1 || apps.ShortNames[0] != "app" {
		t.Fatalf("applications short names = %+v", apps.ShortNames)
	}
}

func TestDiscoveryWhenCRDListFails(t *testing.T) {
	resources := []*metav1.APIResourceList{
		{GroupVersion: "argoproj.io/v1alpha1", APIResources: []metav1.APIResource{
			{Name: "applications", Kind: "Application", Namespaced: true, Verbs: []string{"list"}},
		}},
		{GroupVersion: "networking.k8s.io/v1", APIResources: []metav1.APIResource{
			{Name: "ingresses", Kind: "Ingress", Namespaced: true, Verbs: []string{"list"}},
		}},
	}
	c, _, dyn := objectsTestCluster(t, resources)
	dyn.PrependReactor("list", "customresourcedefinitions", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, nil, errors.New("crds unreachable")
	})

	got, err := c.Discovery(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	byResource := map[string]bool{} // resource.group -> Builtin
	for _, rt := range got {
		byResource[rt.Resource+"."+rt.Group] = rt.Builtin
	}
	// When CRDs can't be read, a group with a dot not ending in .k8s.io is
	// guessed to be a CRD; one ending in .k8s.io is guessed to be built in.
	if builtin, ok := byResource["applications.argoproj.io"]; !ok || builtin {
		t.Fatalf("applications.argoproj.io: got builtin=%v, want false (guessed CRD)", builtin)
	}
	if builtin, ok := byResource["ingresses.networking.k8s.io"]; !ok || !builtin {
		t.Fatalf("ingresses.networking.k8s.io: got builtin=%v, want true (guessed builtin)", builtin)
	}
}

func TestMappingNoMatch(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	q := domain.ListQuery{TypeRef: domain.TypeRef{Group: "widgets.example.com", Version: "v1", Resource: "widgets"}}
	_, err := c.List(context.Background(), q)
	e := domain.AsError(err)
	if e.Status != 404 || !strings.Contains(e.Message, `doesn't have a resource type "widgets.widgets.example.com"`) {
		t.Fatalf("got %+v", e)
	}
}

// A Page names one version of a type for a fleet whose clusters don't all serve it.
func TestMappingAtTheVersionServed(t *testing.T) {
	resources := func(version string) *metav1.APIResourceList {
		return &metav1.APIResourceList{GroupVersion: "notification.toolkit.fluxcd.io/" + version, APIResources: []metav1.APIResource{
			{Name: "alerts", Kind: "Alert", Namespaced: true, Verbs: []string{"get", "list", "watch"}},
		}}
	}
	for _, tc := range []struct {
		name   string
		served []*metav1.APIResourceList
		asked  schema.GroupVersionResource
		want   string // The version answered; empty for none.
	}{
		{"only an older one", []*metav1.APIResourceList{resources("v1beta3")}, schema.GroupVersionResource{Group: "notification.toolkit.fluxcd.io", Version: "v1", Resource: "alerts"}, "v1beta3"},
		{"the one asked, beside others", []*metav1.APIResourceList{resources("v1"), resources("v1beta3")}, schema.GroupVersionResource{Group: "notification.toolkit.fluxcd.io", Version: "v1beta3", Resource: "alerts"}, "v1beta3"},
		{"another resource of the group", []*metav1.APIResourceList{resources("v1")}, schema.GroupVersionResource{Group: "notification.toolkit.fluxcd.io", Version: "v1", Resource: "receivers"}, ""},
		{"a group that only starts alike", []*metav1.APIResourceList{resources("v1")}, schema.GroupVersionResource{Group: "notification", Version: "v1", Resource: "alerts"}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _, _ := objectsTestCluster(t, tc.served)
			m, err := c.mapping(context.Background(), tc.asked)
			if tc.want == "" {
				if e := domain.AsError(err); err == nil || e.Status != 404 {
					t.Fatalf("want a 404, got %+v, %v", m, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if m.Resource.Version != tc.want {
				t.Fatalf("got version %q, want %q", m.Resource.Version, tc.want)
			}
		})
	}
}

func TestMappingForKindInvalid(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	_, err := c.Create(context.Background(), domain.Object{"apiVersion": "apps/v1"}) // no kind
	e := domain.AsError(err)
	if e.Status != 422 || !strings.Contains(e.Message, "apiVersion and kind are required") {
		t.Fatalf("got %+v", e)
	}
}

func TestMappingForKindNoMatch(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	_, err := c.Create(context.Background(), domain.Object{"apiVersion": "widgets.example.com/v1", "kind": "Widget", "metadata": map[string]any{"name": "w"}})
	e := domain.AsError(err)
	if e.Status != 404 || !strings.Contains(e.Message, `no matches for kind "Widget" in version "widgets.example.com/v1"`) {
		t.Fatalf("got %+v", e)
	}
}

func TestCRUDRoundTrip(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	ctx := context.Background()
	q := domain.ListQuery{TypeRef: domain.TypeRef{Group: "apps", Version: "v1", Resource: "deployments"}, Namespace: "prod"}

	created, err := c.Create(ctx, domain.Object{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": map[string]any{"name": "web", "namespace": "prod"}})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if created.Name() != "web" || created.Namespace() != "prod" {
		t.Fatalf("Create result: %+v", created)
	}

	ref := domain.ObjectRef{TypeRef: q.TypeRef, Namespace: "prod", Name: "web"}
	got, err := c.Get(ctx, ref)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if got.Name() != "web" {
		t.Fatalf("Get result: %+v", got)
	}

	list, err := c.List(ctx, q)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(list.Items) != 1 || list.Items[0].Kind() != "Deployment" {
		t.Fatalf("List result: %+v (kind should be filled in by withKind)", list.Items)
	}

	updated, err := c.Update(ctx, domain.Object{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": map[string]any{"name": "web", "namespace": "prod", "labels": map[string]any{"env": "prod"}}})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if labels := updated.Labels(); labels["env"] != "prod" {
		t.Fatalf("Update result: %+v", updated)
	}

	patched, err := c.Patch(ctx, ref, map[string]any{"metadata": map[string]any{"labels": map[string]any{"env": "staging"}}})
	if err != nil {
		t.Fatalf("Patch: %v", err)
	}
	if labels := patched.Labels(); labels["env"] != "staging" {
		t.Fatalf("Patch result: %+v", patched)
	}

	if err := c.Delete(ctx, ref); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, err := c.Get(ctx, ref); domain.StatusOf(err) != 404 {
		t.Fatalf("Get after Delete: %v", err)
	}
}

func TestCreateDefaultsNamespaceForNamespacedTypes(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	created, err := c.Create(context.Background(), domain.Object{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": map[string]any{"name": "web"}})
	if err != nil {
		t.Fatal(err)
	}
	if created.Namespace() != "default" {
		t.Fatalf("got namespace %q, want default", created.Namespace())
	}
}

func TestCreateLeavesAMissingNameToTheServer(t *testing.T) {
	for _, tc := range []struct {
		name     string
		metadata map[string]any
		want     string
	}{
		{"its generateName", map[string]any{"generateName": "team-"}, "team-"},
		{"its kind, with neither", map[string]any{}, "deployment-"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _, dyn := objectsTestCluster(t, deploymentsResources())
			var sent *unstructured.Unstructured
			dyn.PrependReactor("create", "deployments", func(a ktesting.Action) (bool, runtime.Object, error) {
				sent = a.(ktesting.CreateAction).GetObject().(*unstructured.Unstructured)
				return false, nil, nil
			})
			if _, err := c.Create(context.Background(), domain.Object{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": tc.metadata}); err != nil {
				t.Fatal(err)
			}
			if sent.GetName() != "" || sent.GetGenerateName() != tc.want {
				t.Fatalf("sent name %q, generateName %q; want none and %q", sent.GetName(), sent.GetGenerateName(), tc.want)
			}
		})
	}
}

func TestUpdateAndApplyRequireAName(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	obj := domain.Object{"apiVersion": "apps/v1", "kind": "Deployment", "metadata": map[string]any{"generateName": "web-"}}
	for verb, do := range map[string]func(context.Context, domain.Object) (domain.Object, error){"Update": c.Update, "Apply": c.Apply} {
		_, err := do(context.Background(), obj)
		e := domain.AsError(err)
		if e.Status != 422 || !strings.Contains(e.Message, "metadata.name: Required value") {
			t.Fatalf("%s: got %+v", verb, e)
		}
	}
}

func TestPatchIsNotJSON(t *testing.T) {
	c, _, _ := objectsTestCluster(t, deploymentsResources())
	ref := domain.ObjectRef{TypeRef: domain.TypeRef{Group: "apps", Version: "v1", Resource: "deployments"}, Namespace: "prod", Name: "web"}
	_, err := c.Patch(context.Background(), ref, map[string]any{"bad": func() {}})
	if domain.StatusOf(err) != 400 {
		t.Fatalf("got %v", err)
	}
}

func TestNormalizeRejectsUnmarshalableObjects(t *testing.T) {
	_, err := normalize(domain.Object{"bad": func() {}})
	if domain.StatusOf(err) != 400 {
		t.Fatalf("got %v", err)
	}
}

func TestToObjectDropsManagedFields(t *testing.T) {
	u := &unstructured.Unstructured{Object: map[string]any{
		"metadata": map[string]any{"name": "web", "managedFields": []any{map[string]any{"manager": "kubectl"}}},
	}}
	o := toObject(u)
	if _, ok := o.Metadata()["managedFields"]; ok {
		t.Fatalf("managedFields was not removed: %+v", o)
	}
	if o.Name() != "web" {
		t.Fatalf("got %+v", o)
	}
}

func TestGvrOfAndContains(t *testing.T) {
	got := gvrOf(domain.TypeRef{Group: "apps", Version: "v1", Resource: "deployments"})
	want := schema.GroupVersionResource{Group: "apps", Version: "v1", Resource: "deployments"}
	if got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if !contains([]string{"get", "list"}, "list") {
		t.Fatalf("contains should find list")
	}
	if contains([]string{"get", "list"}, "watch") {
		t.Fatalf("contains should not find watch")
	}
}

func TestWaitEstablishedSucceedsImmediatelyWhenAlreadyEstablished(t *testing.T) {
	established := crd("widgets.example.com", "example.com", "v1", true)
	established.Object["status"] = map[string]any{"conditions": []any{
		map[string]any{"type": "Established", "status": "True"},
	}}
	c, _, _ := objectsTestCluster(t, nil, established)
	if err := c.WaitEstablished(context.Background(), "widgets.example.com"); err != nil {
		t.Fatal(err)
	}
}

func TestWaitEstablishedFailsWhenNeverEstablished(t *testing.T) {
	notEstablished := crd("widgets.example.com", "example.com", "v1", true)
	c, _, _ := objectsTestCluster(t, nil, notEstablished)
	ctx, cancel := context.WithTimeout(context.Background(), 700*time.Millisecond)
	defer cancel()
	err := c.WaitEstablished(ctx, "widgets.example.com")
	e := domain.AsError(err)
	if e.Status != 503 || !strings.Contains(e.Message, "is not established after a minute") {
		t.Fatalf("got %+v", e)
	}
}

func TestWaitEstablishedPropagatesGetErrors(t *testing.T) {
	c, _, _ := objectsTestCluster(t, nil)
	err := c.WaitEstablished(context.Background(), "missing.example.com")
	if domain.StatusOf(err) != 404 {
		t.Fatalf("got %v", err)
	}
}
