package http

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/harbur/kubernetic-portal/backend/internal/app"
	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// streamingCluster sends one MODIFIED event per watch, then holds it open until
// it is stopped, reporting that on stopped.
type streamingCluster struct {
	app.ClusterAPI
	stopped chan string
}

func (c *streamingCluster) Watch(ctx context.Context, q domain.ListQuery, name, rv string, fn func(domain.WatchEvent)) error {
	fn(domain.WatchEvent{Type: domain.Modified, Object: domain.Object{"kind": "Deployment", "metadata": map[string]any{"name": name, "resourceVersion": rv + "1"}}})
	<-ctx.Done()
	c.stopped <- name
	return nil
}

// FollowLogs writes three lines, from since, then the container exits.
func (c *streamingCluster) FollowLogs(_ context.Context, ref domain.ObjectRef, container string, since time.Time, _ int, fn func(string)) error {
	for i := range 3 {
		fn(fmt.Sprintf("%s %s/%s line %d", since.Add(time.Duration(i)*time.Second).Format(time.RFC3339), ref.Name, container, i))
	}
	return nil
}

type oneCluster struct{ c *streamingCluster }

func (o oneCluster) Hub() string { return "hub" }
func (o oneCluster) Client(_ context.Context, name string) (app.ClusterAPI, error) {
	if name != "hub" {
		return nil, domain.Unavailable("no route to %s", name)
	}
	return o.c, nil
}

func TestWatchSocket(t *testing.T) {
	c := &streamingCluster{stopped: make(chan string, 1)}
	srv := httptest.NewServer(NewHandler(app.NewService(oneCluster{c}, time.Second, nil), Options{}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/api/watch", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	send := func(m string) {
		if err := conn.Write(ctx, websocket.MessageText, []byte(m)); err != nil {
			t.Fatal(err)
		}
	}
	read := func() watchMessage {
		_, raw, err := conn.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var m watchMessage
		if err := json.Unmarshal(raw, &m); err != nil {
			t.Fatal(err)
		}
		return m
	}

	send(`{"type":"watch","id":"1","cluster":"hub","group":"apps","version":"v1","resource":"deployments","name":"web","resourceVersions":{"hub":"4"}}`)
	if m := read(); m.ID != "1" || m.Event != "MODIFIED" || m.Cluster != "hub" || m.ResourceVersion != "41" || m.Object["$cluster"] != "hub" {
		t.Fatalf("got %+v", m)
	}

	// Watching a cluster the query doesn't name fails that watch alone.
	send(`{"type":"watch","id":"2","cluster":"hub","group":"apps","version":"v1","resource":"deployments","resourceVersions":{"prod":"4"}}`)
	if m := read(); m.ID != "2" || m.Type != "error" || m.Status != 400 {
		t.Fatalf("got %+v", m)
	}

	send(`{"type":"unwatch","id":"1"}`)
	select {
	case name := <-c.stopped:
		if name != "web" {
			t.Fatalf("stopped %q", name)
		}
	case <-ctx.Done():
		t.Fatal("unwatch did not stop the watch")
	}

	// A followed log comes in batches, then ends when the container stops writing.
	send(`{"type":"logs","id":"3","cluster":"hub","namespace":"shop","name":"web-1","container":"app","sinceTime":"2026-09-23T10:00:00Z"}`)
	var lines []string
	for {
		m := read()
		if m.ID != "3" {
			t.Fatalf("got %+v", m)
		}
		if m.Type == "end" {
			break
		}
		if m.Type != "lines" {
			t.Fatalf("got %+v", m)
		}
		lines = append(lines, m.Lines...)
	}
	want := []string{"2026-09-23T10:00:00Z web-1/app line 0", "2026-09-23T10:00:01Z web-1/app line 1", "2026-09-23T10:00:02Z web-1/app line 2"}
	if strings.Join(lines, "\n") != strings.Join(want, "\n") {
		t.Fatalf("lines %q, want %q", lines, want)
	}

	send(`{"type":"logs","id":"4","cluster":"hub","namespace":"shop","name":"web-1","container":"app","sinceTime":"yesterday"}`)
	if m := read(); m.ID != "4" || m.Type != "error" || m.Status != 400 {
		t.Fatalf("got %+v", m)
	}
}

// A config reloaded replaces the handler: the old one's watch connections
// close, their streams stopped, so the UI watches again on the new one.
func TestWatchSocketClosesWhenReplaced(t *testing.T) {
	c := &streamingCluster{stopped: make(chan string, 1)}
	lifetime, replaced := context.WithCancel(context.Background())
	srv := httptest.NewServer(NewHandler(app.NewService(oneCluster{c}, time.Second, nil), Options{Lifetime: lifetime}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/api/watch", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	msg := `{"type":"watch","id":"1","cluster":"hub","group":"apps","version":"v1","resource":"deployments","name":"web","resourceVersions":{"hub":"4"}}`
	if err := conn.Write(ctx, websocket.MessageText, []byte(msg)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := conn.Read(ctx); err != nil {
		t.Fatal(err)
	}

	replaced()
	_, _, err = conn.Read(ctx)
	if websocket.CloseStatus(err) != websocket.StatusServiceRestart {
		t.Fatalf("want the connection closed with 1012 (service restart), got %v", err)
	}
	select {
	case <-c.stopped:
	case <-ctx.Done():
		t.Fatal("the old handler's watch went on")
	}
}
