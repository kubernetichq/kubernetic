package kube

import (
	"encoding/json"
	"net/http"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// Lists and watches ask the API server for what `kubectl get` asks: a Table,
// whose columns the server defines (Kubernetes' own for its types, a CRD's
// printer columns) and whose rows carry the cells it printed. With
// includeObject=Object each row carries the whole object too, so nothing else
// is asked. A server that knows no tables answers with the list as ever.
const tableAccept = "application/json;as=Table;v=v1;g=meta.k8s.io,application/json"

// tableTransport makes every request of the client it wraps one for a Table.
type tableTransport struct{ next http.RoundTripper }

func (t tableTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Accept", tableAccept)
	q := r.URL.Query()
	q.Set("includeObject", "Object")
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
// includeObject): then it has to be asked for plainly.
func tableOf(obj map[string]any) (t table, ok bool) {
	if obj["kind"] != "Table" || obj["apiVersion"] != "meta.k8s.io/v1" {
		return table{}, false
	}
	raw, err := json.Marshal(obj)
	if err != nil || json.Unmarshal(raw, &t) != nil {
		return table{}, false
	}
	for _, r := range t.Rows {
		if r.Object == nil || r.Object["kind"] == "PartialObjectMetadata" {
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
	for _, r := range t.Rows {
		o := each(&unstructured.Unstructured{Object: r.Object})
		if len(cols) > 0 {
			cells := make(map[string]any, len(cols))
			for i, c := range cols {
				if i < len(r.Cells) {
					cells[c.Name] = r.Cells[i]
				}
			}
			o[domain.CellsField] = cells
		}
		out = append(out, o)
	}
	return out
}
