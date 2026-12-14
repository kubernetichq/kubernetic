package http

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/notices"
)

func TestLicenses(t *testing.T) {
	n := notices.Notices{
		Notice: "Kubernetic", License: "Apache", EELicense: "EE",
		Packages: []notices.Package{{Name: "k8s.io/client-go", Version: "v0.37.3", Ecosystem: "go", License: "Apache-2.0", Files: []notices.File{{Name: "LICENSE", Text: "Apache"}}}},
	}
	get := func(opts Options) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		NewHandler(app.NewService(callerClusters{}, time.Second, nil), opts).ServeHTTP(w, httptest.NewRequest("GET", "/api/licenses", nil))
		return w
	}

	w := get(Options{Licenses: &n})
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", w.Code, w.Body)
	}
	var got LicensesModel
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Notice != "Kubernetic" || got.EELicense != "EE" || len(got.Packages) != 1 || got.Packages[0].License != "Apache-2.0" || got.Packages[0].Files[0].Text != "Apache" {
		t.Fatalf("got %+v", got)
	}

	// A binary built without them (go run): 404, saying how to build one with them.
	if w := get(Options{}); w.Code != http.StatusNotFound {
		t.Fatalf("without notices: status = %d, want 404", w.Code)
	}
}
