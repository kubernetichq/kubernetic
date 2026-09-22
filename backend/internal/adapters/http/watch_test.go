package http

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/app"
	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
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
	srv := httptest.NewServer(NewHandler(app.NewService(oneCluster{c}, time.Second), Options{}))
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
}
