package kube

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/meta"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// Lists and watches ask the API server for what `kubectl get` asks: a Table,
// whose columns the server defines (Kubernetes' own for its types, a CRD's
// printer columns) and whose rows carry the cells it printed. With
// includeObject=Object each row carries the whole object too, so nothing else
// is asked. With includeObject=Metadata it carries only its metadata: what a
// metadata-only list, watch or get asks (a Secret's, whose values stay in the
// cluster while its cells still say its type and how many keys it holds). A
// server that knows no tables answers with the list as ever.
const tableAccept = "application/json;as=Table;v=v1;g=meta.k8s.io,application/json"

// tableTransport makes every request of the client it wraps one for a Table,
// whose rows carry what include says: "Object" or "Metadata".
type tableTransport struct {
	next    http.RoundTripper
	include string
}

func (t tableTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Accept", tableAccept)
	q := r.URL.Query()
	q.Set("includeObject", t.include)
	r.URL.RawQuery = q.Encode()
	return t.next.RoundTrip(r)
}

// table is a meta.k8s.io/v1 Table, as far as it is read here.
type table struct {
	Columns []domain.TableColumn `json:"columnDefinitions"`
	Rows    []struct {
		Cells  []any          `json:"cells"`
		Object map[string]any `json:"object"`
	} `json:"rows"`
}

// tableOf reads obj as a Table. ok is false when it isn't one, or when its
// rows don't carry their objects whole (an aggregated API that ignores
// includeObject): then it has to be asked for plainly. A metadata-only one
// takes rows carrying either, each cut to its metadata (stripped) after.
func tableOf(obj map[string]any, metadataOnly bool) (t table, ok bool) {
	if obj["kind"] != "Table" || obj["apiVersion"] != "meta.k8s.io/v1" {
		return table{}, false
	}
	raw, err := json.Marshal(obj)
	if err != nil || json.Unmarshal(raw, &t) != nil {
		return table{}, false
	}
	for _, r := range t.Rows {
		if r.Object == nil || !metadataOnly && r.Object["kind"] == "PartialObjectMetadata" {
			return table{}, false
		}
	}
	return t, true
}

// objects are the table's rows as objects, each with its cells by column name.
// cols are the table's own, or those of the watch's first event: later events
// leave them out.
func (t table) objects(cols []domain.TableColumn, each func(*unstructured.Unstructured) domain.Object) []domain.Object {
	out := make([]domain.Object, 0, len(t.Rows))
	now := time.Now().UTC().Format(time.RFC3339)
	for _, r := range t.Rows {
		o := each(&unstructured.Unstructured{Object: r.Object})
		if len(cols) > 0 {
			cells := make(map[string]any, len(cols))
			for i, c := range cols {
				if i < len(r.Cells) {
					cells[c.Name] = r.Cells[i]
					if s, _ := r.Cells[i].(string); strings.HasSuffix(s, " ago)") {
						o[domain.PrintedAtField] = now
					}
				}
			}
			o[domain.CellsField] = cells
		}
		out = append(out, o)
	}
	return out
}

// stripped is u cut to its metadata, as an object of the kind m names: a
// row's PartialObjectMetadata as what it stands for, and whatever more a
// server sent left behind. A Secret's comes without the copy of the whole
// object `kubectl apply` keeps in an annotation: its values are in it.
func stripped(u *unstructured.Unstructured, m *meta.RESTMapping) *unstructured.Unstructured {
	md, _ := u.Object["metadata"].(map[string]any)
	if m.GroupVersionKind.GroupKind() == (schema.GroupKind{Kind: "Secret"}) {
		unstructured.RemoveNestedField(md, "annotations", corev1.LastAppliedConfigAnnotation)
	}
	return &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": m.GroupVersionKind.GroupVersion().String(),
		"kind":       m.GroupVersionKind.Kind,
		"metadata":   md,
	}}
}
