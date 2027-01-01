package kube

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/rest"
	ktesting "k8s.io/client-go/testing"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

func TestEachLine(t *testing.T) {
	long := strings.Repeat("x", maxLogLine+10)
	tests := []struct {
		name, in string
		want     []string
	}{
		{"lines", "a\nb\r\nc\n", []string{"a", "b", "c"}},
		{"last line without newline", "a\nb", []string{"a", "b"}},
		{"empty lines kept", "a\n\nb\n", []string{"a", "", "b"}},
		{"nothing", "", nil},
		{"too long a line is cut, and the next one follows", "a\n" + long + "\nb\n", []string{"a", long[:maxLogLine] + truncatedMark, "b"}},
		{"too long a last line", long, []string{long[:maxLogLine] + truncatedMark}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var got []string
			if err := eachLine(strings.NewReader(tt.in), func(l string) { got = append(got, l) }); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, tt.want) {
				t.Fatalf("got %d lines %.80q, want %d %.80q", len(got), got, len(tt.want), tt.want)
			}
		})
	}
}

func TestLogs(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	typed.PrependReactor("get", "pods", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, &runtime.Unknown{Raw: []byte("line1\nline2\n")}, nil
	})
	ref := domain.ObjectRef{Namespace: "prod", Name: "web"}
	got, err := c.Logs(context.Background(), ref, "app", false, 100)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, []string{"line1", "line2"}) {
		t.Fatalf("got %q", got)
	}
}

func TestLogsPrevious(t *testing.T) {
	for _, previous := range []bool{false, true} {
		c, typed, _ := objectsTestCluster(t, nil)
		var opts *corev1.PodLogOptions
		typed.PrependReactor("get", "pods", func(a ktesting.Action) (bool, runtime.Object, error) {
			opts, _ = a.(ktesting.GenericAction).GetValue().(*corev1.PodLogOptions)
			return true, &runtime.Unknown{Raw: []byte("line1\n")}, nil
		})
		if _, err := c.Logs(context.Background(), domain.ObjectRef{Namespace: "prod", Name: "web"}, "app", previous, 100); err != nil {
			t.Fatal(err)
		}
		if opts == nil || opts.Previous != previous || opts.Container != "app" {
			t.Fatalf("previous %v: asked with %+v", previous, opts)
		}
	}
}

func TestLogsError(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	typed.PrependReactor("get", "pods", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewNotFound(schema.GroupResource{Resource: "pods"}, "web")
	})
	ref := domain.ObjectRef{Namespace: "prod", Name: "web"}
	_, err := c.Logs(context.Background(), ref, "app", false, 100)
	if domain.StatusOf(err) != 404 {
		t.Fatalf("got %v", err)
	}
}

func TestFollowLogs(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	typed.PrependReactor("get", "pods", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, &runtime.Unknown{Raw: []byte("a\nb\n")}, nil
	})
	ref := domain.ObjectRef{Namespace: "prod", Name: "web"}
	var got []string
	err := c.FollowLogs(context.Background(), ref, "app", time.Time{}, 10, func(l string) { got = append(got, l) })
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, []string{"a", "b"}) {
		t.Fatalf("got %q", got)
	}
}

func TestFollowLogsWithSince(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	typed.PrependReactor("get", "pods", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, &runtime.Unknown{Raw: []byte("a\n")}, nil
	})
	ref := domain.ObjectRef{Namespace: "prod", Name: "web"}
	err := c.FollowLogs(context.Background(), ref, "app", time.Unix(1000, 0), 10, func(string) {})
	if err != nil {
		t.Fatal(err)
	}
}

func TestFollowLogsError(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	typed.PrependReactor("get", "pods", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewNotFound(schema.GroupResource{Resource: "pods"}, "web")
	})
	ref := domain.ObjectRef{Namespace: "prod", Name: "web"}
	err := c.FollowLogs(context.Background(), ref, "app", time.Time{}, 10, func(string) {})
	if domain.StatusOf(err) != 404 {
		t.Fatalf("got %v", err)
	}
}

func TestSizeQueueNext(t *testing.T) {
	ch := make(chan domain.TerminalSize, 1)
	q := sizeQueue(ch)
	ch <- domain.TerminalSize{Cols: 80, Rows: 24}
	got := q.Next()
	if got == nil || got.Width != 80 || got.Height != 24 {
		t.Fatalf("got %+v", got)
	}
	close(ch)
	if got := q.Next(); got != nil {
		t.Fatalf("got %+v after close, want nil", got)
	}
}

// An API server that refuses the WebSocket upgrade (OpenShift's, answering
// 403) is asked again over SPDY, as kubectl does.
func TestExecFallsBackToSPDY(t *testing.T) {
	var methods []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		methods = append(methods, r.Method)
		w.WriteHeader(http.StatusForbidden)
	}))
	defer srv.Close()
	c, err := NewCluster("x", &rest.Config{Host: srv.URL}, Limits{QPS: 10, Burst: 10})
	if err != nil {
		t.Fatal(err)
	}
	ref := domain.ObjectRef{Namespace: "ns", Name: "pod"}
	_, err = c.Exec(context.Background(), ref, "c", []string{"sh"}, domain.ExecStreams{Stdin: strings.NewReader(""), Stdout: &strings.Builder{}})
	if err == nil {
		t.Fatal("want an error")
	}
	if !slices.Equal(methods, []string{http.MethodGet, http.MethodPost}) {
		t.Fatalf("requests %v, want a WebSocket GET and then a SPDY POST", methods)
	}
}
