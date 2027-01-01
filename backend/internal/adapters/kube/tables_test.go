package kube

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/rest"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

const podColumns = `[
	{"name":"Name","type":"string","format":"name","description":"Name must be unique within a namespace."},
	{"name":"Ready","type":"string","description":"The aggregate readiness state of this pod for accepting traffic."},
	{"name":"IP","type":"string","priority":1}
]`

func podRow(name, rv, ready, ip, object string) string {
	if object == "" {
		object = fmt.Sprintf(`{"kind":"Pod","apiVersion":"v1","metadata":{"name":%q,"namespace":"a","resourceVersion":%q,"managedFields":[{}]},"spec":{"nodeName":"n1"}}`, name, rv)
	}
	return fmt.Sprintf(`{"cells":[%q,%q,%q],"object":%s}`, name, ready, ip, object)
}

// tableServer is an API server that serves pods, as Tables to those who ask
// for one, with rows as partial tells them to carry only metadata.
func tableServer(t *testing.T, partial bool, asked *[]string) *Cluster {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api":
			fmt.Fprint(w, `{"kind":"APIVersions","versions":["v1"]}`)
		case "/apis":
			fmt.Fprint(w, `{"kind":"APIGroupList","groups":[]}`)
		case "/api/v1":
			fmt.Fprint(w, `{"kind":"APIResourceList","groupVersion":"v1","resources":[{"name":"pods","kind":"Pod","namespaced":true,"verbs":["get","list","watch"]}]}`)
		case "/api/v1/namespaces/a/pods":
			table := strings.Contains(r.Header.Get("Accept"), "as=Table")
			watching := r.URL.Query().Get("watch") == "true"
			*asked = append(*asked, fmt.Sprintf("table=%t includeObject=%s watch=%t", table, r.URL.Query().Get("includeObject"), watching))
			object := ""
			if partial {
				object = `{"kind":"PartialObjectMetadata","apiVersion":"meta.k8s.io/v1","metadata":{"name":"web","namespace":"a"}}`
			}
			switch {
			case !table && watching:
				fmt.Fprint(w, `{"type":"ADDED","object":{"kind":"Pod","apiVersion":"v1","metadata":{"name":"web","namespace":"a","resourceVersion":"11"}}}`+"\n")
			case !table:
				fmt.Fprint(w, `{"kind":"PodList","apiVersion":"v1","metadata":{"resourceVersion":"10"},"items":[{"metadata":{"name":"web","namespace":"a"}}]}`)
			case watching:
				// Only the first event names the columns.
				fmt.Fprintf(w, `{"type":"ADDED","object":{"kind":"Table","apiVersion":"meta.k8s.io/v1","columnDefinitions":%s,"rows":[%s]}}`+"\n", strings.ReplaceAll(podColumns, "\n", ""), podRow("web", "11", "0/1", "", object))
				fmt.Fprintf(w, `{"type":"MODIFIED","object":{"kind":"Table","apiVersion":"meta.k8s.io/v1","rows":[%s]}}`+"\n", podRow("web", "12", "1/1", "10.0.0.7", object))
				fmt.Fprint(w, `{"type":"BOOKMARK","object":{"kind":"Table","apiVersion":"meta.k8s.io/v1","metadata":{"resourceVersion":"20"},"rows":[{"cells":["","",""],"object":{"kind":"Pod","apiVersion":"v1","metadata":{"resourceVersion":"20"}}}]}}`+"\n")
			default:
				fmt.Fprintf(w, `{"kind":"Table","apiVersion":"meta.k8s.io/v1","metadata":{"resourceVersion":"10"},"columnDefinitions":%s,"rows":[%s]}`, podColumns, podRow("web", "9", "1/1", "10.0.0.7", object))
			}
		case "/api/v1/namespaces/a/pods/web":
			table := strings.Contains(r.Header.Get("Accept"), "as=Table")
			*asked = append(*asked, fmt.Sprintf("get table=%t includeObject=%s", table, r.URL.Query().Get("includeObject")))
			object := `{"kind":"Pod","apiVersion":"v1","metadata":{"name":"web","namespace":"a","resourceVersion":"9"},"spec":{"nodeName":"n1"}}`
			if !table {
				fmt.Fprint(w, object)
				return
			}
			if partial {
				object = `{"kind":"PartialObjectMetadata","apiVersion":"meta.k8s.io/v1","metadata":{"name":"web","namespace":"a","resourceVersion":"9"}}`
			}
			fmt.Fprintf(w, `{"kind":"Table","apiVersion":"meta.k8s.io/v1","columnDefinitions":%s,"rows":[%s]}`, podColumns, podRow("web", "9", "1/1", "10.0.0.7", object))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	c, err := NewCluster("test", &rest.Config{Host: srv.URL}, Limits{QPS: 100, Burst: 100})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

var podsQuery = domain.ListQuery{TypeRef: domain.TypeRef{Cluster: "test", Version: "v1", Resource: "pods"}, Namespace: "a"}

func TestListAsksForATable(t *testing.T) {
	var asked []string
	c := tableServer(t, false, &asked)
	l, err := c.List(context.Background(), podsQuery)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"table=true includeObject=Object watch=false"}; !slices.Equal(asked, want) {
		t.Fatalf("asked %q, want %q", asked, want)
	}
	if l.ResourceVersion != "10" || len(l.Items) != 1 {
		t.Fatalf("got %+v", l)
	}
	if len(l.Columns) != 3 || l.Columns[0].Format != "name" || l.Columns[1].Description == "" || l.Columns[2].Priority != 1 {
		t.Fatalf("columns %+v", l.Columns)
	}
	o := l.Items[0]
	if o.Kind() != "Pod" || o.Name() != "web" || o.Lookup("spec", "nodeName") != "n1" {
		t.Fatalf("the row's object should come whole: %+v", o)
	}
	if _, has := o.Metadata()["managedFields"]; has {
		t.Fatal("managedFields should be dropped")
	}
	cells, _ := o[domain.CellsField].(map[string]any)
	if cells["Ready"] != "1/1" || cells["IP"] != "10.0.0.7" {
		t.Fatalf("cells %+v", cells)
	}
}

func TestRowsWithARelativeTimeSayWhenTheyWerePrinted(t *testing.T) {
	tbl := table{}
	if err := json.Unmarshal([]byte(`{"rows":[{"cells":["14 (2m ago)"],"object":{}},{"cells":["0"],"object":{}}]}`), &tbl); err != nil {
		t.Fatal(err)
	}
	rows := tbl.objects([]domain.TableColumn{{Name: "Restarts"}}, func(u *unstructured.Unstructured) domain.Object { return u.Object })
	at, _ := rows[0][domain.PrintedAtField].(string)
	if printed, err := time.Parse(time.RFC3339, at); err != nil || time.Since(printed) > time.Minute {
		t.Fatalf("printed at %q", at)
	}
	if _, has := rows[1][domain.PrintedAtField]; has {
		t.Fatal("a row with no relative time shouldn't say when it was printed")
	}
}

// An aggregated API may print a table but leave the objects out of its rows.
func TestListFallsBackWhenRowsCarryNoObjects(t *testing.T) {
	var asked []string
	c := tableServer(t, true, &asked)
	l, err := c.List(context.Background(), podsQuery)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"table=true includeObject=Object watch=false", "table=false includeObject= watch=false"}; !slices.Equal(asked, want) {
		t.Fatalf("asked %q, want %q", asked, want)
	}
	if len(l.Items) != 1 || l.Items[0].Kind() != "Pod" || len(l.Columns) != 0 || l.Items[0][domain.CellsField] != nil {
		t.Fatalf("got %+v", l)
	}
}

func watchPods(t *testing.T, c *Cluster, name string) []string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var got []string
	err := c.Watch(ctx, podsQuery, name, "10", func(e domain.WatchEvent) {
		s := e.Type + " " + e.ResourceVersion
		if e.Object != nil {
			cells, _ := e.Object[domain.CellsField].(map[string]any)
			s += fmt.Sprintf("%s/%s ready=%v ip=%v", e.Object.Kind(), e.Object.Name(), cells["Ready"], cells["IP"])
		}
		got = append(got, s)
	})
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestWatchReadsTableEvents(t *testing.T) {
	var asked []string
	c := tableServer(t, false, &asked)
	got := watchPods(t, c, "")
	want := []string{"ADDED Pod/web ready=0/1 ip=", "MODIFIED Pod/web ready=1/1 ip=10.0.0.7", "BOOKMARK 20"}
	if !slices.Equal(got, want) {
		t.Fatalf("events %q, want %q", got, want)
	}
	if want := []string{"table=true includeObject=Object watch=true"}; !slices.Equal(asked, want) {
		t.Fatalf("asked %q, want %q", asked, want)
	}
}

func TestWatchFallsBackWhenRowsCarryNoObjects(t *testing.T) {
	var asked []string
	c := tableServer(t, true, &asked)
	got := watchPods(t, c, "")
	if want := []string{"ADDED Pod/web ready=<nil> ip=<nil>"}; !slices.Equal(got, want) {
		t.Fatalf("events %q, want %q", got, want)
	}
	if len(asked) != 2 || asked[1] != "table=false includeObject= watch=true" {
		t.Fatalf("asked %q", asked)
	}
}

// One object is watched for itself: no table.
func TestWatchOfOneObjectIsPlain(t *testing.T) {
	var asked []string
	c := tableServer(t, false, &asked)
	watchPods(t, c, "web")
	if want := []string{"table=false includeObject= watch=true"}; !slices.Equal(asked, want) {
		t.Fatalf("asked %q, want %q", asked, want)
	}
}

// A metadata-only list asks for rows of metadata, and keeps no more than
// that even from a server that sends its objects whole.
func TestMetadataOnlyListKeepsMetadataAndCells(t *testing.T) {
	q := podsQuery
	q.MetadataOnly = true
	for _, partial := range []bool{true, false} {
		var asked []string
		c := tableServer(t, partial, &asked)
		l, err := c.List(context.Background(), q)
		if err != nil {
			t.Fatal(err)
		}
		if want := []string{"table=true includeObject=Metadata watch=false"}; !slices.Equal(asked, want) {
			t.Fatalf("asked %q, want %q", asked, want)
		}
		o := l.Items[0]
		if o.Kind() != "Pod" || o.APIVersion() != "v1" || o.Name() != "web" || o["spec"] != nil {
			t.Fatalf("partial=%t: the row should be the object's metadata alone: %+v", partial, o)
		}
		if cells, _ := o[domain.CellsField].(map[string]any); cells["Ready"] != "1/1" {
			t.Fatalf("cells %+v", cells)
		}
	}
}

// Even one object is watched as its row, when its metadata is all it may be.
func TestMetadataOnlyWatchOfOneObject(t *testing.T) {
	var asked []string
	c := tableServer(t, false, &asked)
	q := podsQuery
	q.MetadataOnly = true
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var objs []domain.Object
	if err := c.Watch(ctx, q, "web", "10", func(e domain.WatchEvent) {
		if e.Object != nil {
			objs = append(objs, e.Object)
		}
	}); err != nil {
		t.Fatal(err)
	}
	if want := []string{"table=true includeObject=Metadata watch=true"}; !slices.Equal(asked, want) {
		t.Fatalf("asked %q, want %q", asked, want)
	}
	if len(objs) != 2 || objs[0].Kind() != "Pod" || objs[0]["spec"] != nil {
		t.Fatalf("events %+v", objs)
	}
}

func TestMetadataOnlyGet(t *testing.T) {
	ref := domain.ObjectRef{TypeRef: podsQuery.TypeRef, Namespace: "a", Name: "web", MetadataOnly: true}
	for _, partial := range []bool{true, false} {
		var asked []string
		c := tableServer(t, partial, &asked)
		o, err := c.Get(context.Background(), ref)
		if err != nil {
			t.Fatal(err)
		}
		if want := []string{"get table=true includeObject=Metadata"}; !slices.Equal(asked, want) {
			t.Fatalf("asked %q, want %q", asked, want)
		}
		if o.Kind() != "Pod" || o.Name() != "web" || o["spec"] != nil {
			t.Fatalf("partial=%t: got %+v", partial, o)
		}
		if cells, _ := o[domain.CellsField].(map[string]any); cells["IP"] != "10.0.0.7" {
			t.Fatalf("cells %+v", cells)
		}
	}
	// Whole, as ever.
	var asked []string
	c := tableServer(t, false, &asked)
	ref.MetadataOnly = false
	o, err := c.Get(context.Background(), ref)
	if err != nil || o.Lookup("spec", "nodeName") != "n1" {
		t.Fatalf("got %+v, %v", o, err)
	}
}

// `kubectl apply` keeps what it applied in an annotation, a Secret's values
// too: listed, watched or got by its metadata alone, it comes without it.
func TestMetadataOnlySecretLeavesOutWhatWasApplied(t *testing.T) {
	const applied = "kubectl.kubernetes.io/last-applied-configuration"
	object := func(kind string) string {
		return fmt.Sprintf(`{"kind":%q,"apiVersion":"v1","metadata":{"name":"db","namespace":"a","resourceVersion":"11","annotations":{"team":"payments",%q:"{\"stringData\":{\"password\":\"hunter2\"}}"}}}`, kind, applied)
	}
	table := func(kind string) string {
		return fmt.Sprintf(`{"kind":"Table","apiVersion":"meta.k8s.io/v1","metadata":{"resourceVersion":"10"},"columnDefinitions":[{"name":"Name","type":"string"}],"rows":[{"cells":["db"],"object":%s}]}`, object(kind))
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		kinds := map[string]string{"secrets": "Secret", "configmaps": "ConfigMap"}
		parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/v1/namespaces/a/"), "/")
		switch kind := kinds[parts[0]]; {
		case r.URL.Path == "/api":
			fmt.Fprint(w, `{"kind":"APIVersions","versions":["v1"]}`)
		case r.URL.Path == "/apis":
			fmt.Fprint(w, `{"kind":"APIGroupList","groups":[]}`)
		case r.URL.Path == "/api/v1":
			fmt.Fprint(w, `{"kind":"APIResourceList","groupVersion":"v1","resources":[{"name":"secrets","kind":"Secret","namespaced":true,"verbs":["get","list","watch"]},{"name":"configmaps","kind":"ConfigMap","namespaced":true,"verbs":["get","list","watch"]}]}`)
		case kind == "":
			http.NotFound(w, r)
		case r.URL.Query().Get("watch") == "true":
			fmt.Fprintf(w, `{"type":"ADDED","object":%s}`+"\n", table(kind))
		case strings.Contains(r.Header.Get("Accept"), "as=Table"):
			fmt.Fprint(w, table(kind))
		default:
			fmt.Fprint(w, object(kind))
		}
	}))
	t.Cleanup(srv.Close)
	c, err := NewCluster("test", &rest.Config{Host: srv.URL}, Limits{QPS: 100, Burst: 100})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for resource, want := range map[string]bool{"secrets": false, "configmaps": true} {
		typ := domain.TypeRef{Version: "v1", Resource: resource}
		got := map[string]domain.Object{}
		l, err := c.List(ctx, domain.ListQuery{TypeRef: typ, Namespace: "a", MetadataOnly: true})
		if err != nil {
			t.Fatal(err)
		}
		got["list"] = l.Items[0]
		if err := c.Watch(ctx, domain.ListQuery{TypeRef: typ, Namespace: "a", MetadataOnly: true}, "", "10", func(e domain.WatchEvent) {
			if e.Object != nil {
				got["watch"] = e.Object
			}
		}); err != nil {
			t.Fatal(err)
		}
		if got["get"], err = c.Get(ctx, domain.ObjectRef{TypeRef: typ, Namespace: "a", Name: "db", MetadataOnly: true}); err != nil {
			t.Fatal(err)
		}
		for _, how := range []string{"list", "watch", "get"} {
			a, _ := got[how].Metadata()["annotations"].(map[string]any)
			if _, has := a[applied]; has != want || a["team"] != "payments" {
				t.Errorf("%s of %s: annotations %v, want %s kept: %t", how, resource, a, applied, want)
			}
		}
		// Whole, for the YAML tab and an edit: as it is.
		whole, err := c.Get(ctx, domain.ObjectRef{TypeRef: typ, Namespace: "a", Name: "db"})
		if err != nil {
			t.Fatal(err)
		}
		if a, _ := whole.Metadata()["annotations"].(map[string]any); a[applied] == nil {
			t.Errorf("whole %s lost %s", resource, applied)
		}
	}
}
