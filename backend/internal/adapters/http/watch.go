package http

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/kubernetichq/kubernetic/backend/internal/app"
	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

// maxStreams bounds the watches and log streams one connection may hold open at once.
const maxStreams = 256

// closeReloaded closes a watch connection whose config was replaced: the UI
// (ui/src/api/watchSocket.ts) lists again and watches at once. A code of our
// own (4000 and up are applications'), since WebKit, the macOS app's, hands
// the page 1005 (no status) for 1012, the standard's service restart.
const closeReloaded websocket.StatusCode = 4012

// watchPing keeps an idle connection open through proxies that drop quiet ones.
const watchPing = 30 * time.Second

// Log lines go out in batches, so a chatty container isn't a message per line.
const (
	logFlushEvery = 100 * time.Millisecond
	logBatchMax   = 500
)

// watchHandler multiplexes a browser tab's streams over one WebSocket, since a
// browser opens only a handful of HTTP/1.1 connections per host: watches of
// what lists returned, and containers' logs as they are written. Every message
// is JSON; each stream runs as the caller until unwatched, or until it ends.
//
//	client → server  {"type":"watch","id":"1","cluster":"prod-*","group":"apps","version":"v1",
//	                  "resource":"deployments","namespace":"","labelSelector":"","name":"",
//	                  "resourceVersions":{"prod-eu":"4711"}}
//	                 {"type":"logs","id":"2","cluster":"prod-eu","namespace":"shop","name":"web-5d9f",
//	                  "container":"web","sinceTime":"2026-09-23T10:00:00.123Z"}
//	                 {"type":"unwatch","id":"1"}
//	server → client  {"type":"event","id":"1","event":"MODIFIED","cluster":"prod-eu","resourceVersion":"4712","object":{…}}
//	                 {"type":"event","id":"1","event":"BOOKMARK","cluster":"prod-eu","resourceVersion":"4800"}
//	                 {"type":"lines","id":"2","lines":["2026-09-23T10:00:01.5Z GET /","…"]}
//	                 {"type":"end","id":"2"}     the container stopped writing: exited or restarted
//	                 {"type":"error","id":"1","status":410,"reason":"Expired","message":"…"}
type watchHandler struct {
	svc *app.Service
	// lifetime, when set, ends every connection with it (see Options.Lifetime).
	lifetime context.Context
}

type watchMessage struct {
	Type             string            `json:"type"`
	ID               string            `json:"id"`
	Cluster          string            `json:"cluster,omitempty"`
	Group            string            `json:"group,omitempty"`
	Version          string            `json:"version,omitempty"`
	Resource         string            `json:"resource,omitempty"`
	Namespace        string            `json:"namespace,omitempty"`
	LabelSelector    string            `json:"labelSelector,omitempty"`
	MetadataOnly     bool              `json:"metadataOnly,omitempty"`
	Name             string            `json:"name,omitempty"`
	ResourceVersions map[string]string `json:"resourceVersions,omitempty"`
	Container        string            `json:"container,omitempty"`
	SinceTime        string            `json:"sinceTime,omitempty"`

	Event           string     `json:"event,omitempty"`
	ResourceVersion string     `json:"resourceVersion,omitempty"`
	Object          KubeObject `json:"object,omitempty"`
	Lines           []string   `json:"lines,omitempty"`
	Status          int        `json:"status,omitempty"`
	Reason          string     `json:"reason,omitempty"`
	Message         string     `json:"message,omitempty"`
}

func (m watchMessage) query() domain.WatchQuery {
	group := m.Group
	if group == coreGroup {
		group = ""
	}
	return domain.WatchQuery{
		ListQuery: domain.ListQuery{
			TypeRef:   domain.TypeRef{Cluster: m.Cluster, Group: group, Version: m.Version, Resource: m.Resource},
			Namespace: m.Namespace, LabelSelector: m.LabelSelector, MetadataOnly: m.MetadataOnly,
		},
		Name:             m.Name,
		ResourceVersions: m.ResourceVersions,
	}
}

func (m watchMessage) pod() domain.ObjectRef {
	return domain.ObjectRef{TypeRef: domain.TypeRef{Cluster: m.Cluster, Version: "v1", Resource: "pods"}, Namespace: m.Namespace, Name: m.Name}
}

func (h *watchHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Accept checks that the page opening it is served from this same host.
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		// Accept has answered already; without this, nothing says why watches fail.
		slog.Warn("watch connection refused", "origin", r.Header.Get("Origin"), "host", r.Host, "err", err)
		return
	}
	defer conn.CloseNow()
	slog.Info("watch connection opened", "origin", r.Header.Get("Origin"))
	defer slog.Info("watch connection closed")
	// The request's context ends with the connection: so do its streams.
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	if h.lifetime != nil {
		// Replaced by a reloaded config: the UI watches again on the new one.
		defer context.AfterFunc(h.lifetime, func() {
			slog.Info("watch connection closed: the config was reloaded")
			conn.Close(closeReloaded, "the portal's config was reloaded")
			cancel()
		})()
	}

	var mu sync.Mutex
	send := func(m watchMessage) {
		raw, _ := json.Marshal(m)
		mu.Lock()
		defer mu.Unlock()
		if conn.Write(ctx, websocket.MessageText, raw) != nil {
			cancel()
		}
	}
	fail := func(id string, err error) {
		e := domain.AsError(err)
		send(watchMessage{Type: "error", ID: id, Status: e.Status, Reason: e.Reason, Message: e.Message})
	}

	go func() {
		t := time.NewTicker(watchPing)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if conn.Ping(ctx) != nil {
					cancel()
					return
				}
			}
		}
	}()

	type running struct{ cancel context.CancelFunc }
	var (
		smu     sync.Mutex
		streams = map[string]*running{}
	)
	// stop ends stream id; given s, only if id is still that stream.
	stop := func(id string, s *running) {
		smu.Lock()
		defer smu.Unlock()
		if cur, ok := streams[id]; ok && (s == nil || cur == s) {
			cur.cancel()
			delete(streams, id)
		}
	}
	// start runs one stream until it ends or is unwatched. run returns nil when
	// its stream ended on its own, which ends says how to tell the client.
	start := func(id string, run func(ctx context.Context) error, ended func() error) {
		smu.Lock()
		_, dup := streams[id]
		full := len(streams) >= maxStreams
		var (
			sctx context.Context
			self *running
		)
		if !dup && !full {
			var scancel context.CancelFunc
			sctx, scancel = context.WithCancel(ctx)
			self = &running{cancel: scancel}
			streams[id] = self
		}
		smu.Unlock()
		switch {
		case dup:
			fail(id, domain.BadRequest("stream %s is already running", id))
			return
		case full:
			fail(id, &domain.Error{Status: http.StatusTooManyRequests, Reason: "TooManyRequests", Message: "too many streams on one connection"})
			return
		}
		go func() {
			err := run(sctx)
			// An unwatched stream ends quietly; one that ended on its own says so.
			if sctx.Err() == nil {
				if err == nil {
					err = ended()
				}
				if err != nil {
					fail(id, err)
				} else {
					send(watchMessage{Type: "end", ID: id})
				}
			}
			stop(id, self)
		}()
	}

	for {
		_, raw, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var m watchMessage
		if json.Unmarshal(raw, &m) != nil || m.ID == "" {
			continue
		}
		switch m.Type {
		case "unwatch":
			stop(m.ID, nil)
		case "watch":
			id, q := m.ID, m.query()
			start(id, func(ctx context.Context) error {
				return h.svc.Watch(ctx, q, func(e domain.WatchEvent) {
					send(watchMessage{Type: "event", ID: id, Event: e.Type, Cluster: e.Cluster, ResourceVersion: e.ResourceVersion, Object: KubeObject(e.Object)})
				})
			}, func() error { return domain.Unavailable("the watch ended") })
		case "logs":
			var since time.Time
			if m.SinceTime != "" {
				if since, err = time.Parse(time.RFC3339Nano, m.SinceTime); err != nil {
					fail(m.ID, domain.BadRequest("sinceTime %q is not an RFC 3339 time", m.SinceTime))
					continue
				}
			}
			id, ref, container := m.ID, m.pod(), m.Container
			start(id, func(ctx context.Context) error {
				return h.followLogs(ctx, ref, container, since, func(lines []string) {
					send(watchMessage{Type: "lines", ID: id, Lines: lines})
				})
			}, func() error { return nil })
		}
	}
}

// followLogs streams a container's lines to emit in batches, flushed every
// logFlushEvery or every logBatchMax lines, and once more at the end.
func (h *watchHandler) followLogs(ctx context.Context, ref domain.ObjectRef, container string, since time.Time, emit func([]string)) error {
	var (
		mu      sync.Mutex // guards pending
		flushMu sync.Mutex // keeps batches in order
		pending []string
	)
	flush := func() {
		flushMu.Lock()
		defer flushMu.Unlock()
		mu.Lock()
		batch := pending
		pending = nil
		mu.Unlock()
		if len(batch) > 0 {
			emit(batch)
		}
	}
	done := make(chan struct{})
	go func() {
		t := time.NewTicker(logFlushEvery)
		defer t.Stop()
		for {
			select {
			case <-done:
				return
			case <-t.C:
				flush()
			}
		}
	}()
	err := h.svc.FollowLogs(ctx, ref, container, since, func(line string) {
		mu.Lock()
		pending = append(pending, line)
		full := len(pending) >= logBatchMax
		mu.Unlock()
		if full {
			flush()
		}
	})
	close(done)
	flush()
	return err
}
