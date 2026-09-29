package kube

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	ktesting "k8s.io/client-go/testing"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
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
	got, err := c.Logs(context.Background(), ref, "app", 100)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, []string{"line1", "line2"}) {
		t.Fatalf("got %q", got)
	}
}

func TestLogsError(t *testing.T) {
	c, typed, _ := objectsTestCluster(t, nil)
	typed.PrependReactor("get", "pods", func(ktesting.Action) (bool, runtime.Object, error) {
		return true, nil, apierrors.NewNotFound(schema.GroupResource{Resource: "pods"}, "web")
	})
	ref := domain.ObjectRef{Namespace: "prod", Name: "web"}
	_, err := c.Logs(context.Background(), ref, "app", 100)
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
