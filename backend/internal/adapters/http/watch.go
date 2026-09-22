package http

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/app"
	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// maxWatches bounds the watches one connection may hold open at once.
const maxWatches = 256

// watchPing keeps an idle connection open through proxies that drop quiet ones.
const watchPing = 30 * time.Second

// watchHandler multiplexes a browser tab's watches over one WebSocket, since a
// browser opens only a handful of HTTP/1.1 connections per host. Every
// message is JSON:
//
//	client → server  {"type":"watch","id":"1","cluster":"prod-*","group":"apps","version":"v1",
//	                  "resource":"deployments","namespace":"","labelSelector":"","name":"",
//	                  "resourceVersions":{"prod-eu":"4711"}}
//	                 {"type":"unwatch","id":"1"}
//	server → client  {"type":"event","id":"1","event":"MODIFIED","cluster":"prod-eu","resourceVersion":"4712","object":{…}}
//	                 {"type":"event","id":"1","event":"BOOKMARK","cluster":"prod-eu","resourceVersion":"4800"}
//	                 {"type":"error","id":"1","status":410,"reason":"Expired","message":"…"}
//
// A watch starts from the resourceVersions a list returned and runs as the
// caller until unwatched, or until it fails with an error, which ends it.
type watchHandler struct {
	svc *app.Service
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
	Name             string            `json:"name,omitempty"`
	ResourceVersions map[string]string `json:"resourceVersions,omitempty"`

	Event           string     `json:"event,omitempty"`
	ResourceVersion string     `json:"resourceVersion,omitempty"`
	Object          KubeObject `json:"object,omitempty"`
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
			Namespace: m.Namespace, LabelSelector: m.LabelSelector,
		},
		Name:             m.Name,
		ResourceVersions: m.ResourceVersions,
	}
}

func (h *watchHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Accept checks that the page opening it is served from this same host.
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow()
	// The request's context ends with the connection: so do its watches.
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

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
		wmu     sync.Mutex
		watches = map[string]*running{}
	)
	// stop ends watch id; given w, only if id is still that watch.
	stop := func(id string, w *running) {
		wmu.Lock()
		defer wmu.Unlock()
		if cur, ok := watches[id]; ok && (w == nil || cur == w) {
			cur.cancel()
			delete(watches, id)
		}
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
			wmu.Lock()
			_, dup := watches[m.ID]
			full := len(watches) >= maxWatches
			var (
				wctx context.Context
				self *running
			)
			if !dup && !full {
				var wcancel context.CancelFunc
				wctx, wcancel = context.WithCancel(ctx)
				self = &running{cancel: wcancel}
				watches[m.ID] = self
			}
			wmu.Unlock()
			switch {
			case dup:
				fail(m.ID, domain.BadRequest("watch %s is already running", m.ID))
				continue
			case full:
				fail(m.ID, &domain.Error{Status: http.StatusTooManyRequests, Reason: "TooManyRequests", Message: "too many watches on one connection"})
				continue
			}
			go func(id string, q domain.WatchQuery) {
				err := h.svc.Watch(wctx, q, func(e domain.WatchEvent) {
					send(watchMessage{Type: "event", ID: id, Event: e.Type, Cluster: e.Cluster, ResourceVersion: e.ResourceVersion, Object: KubeObject(e.Object)})
				})
				// An unwatched watch ends quietly; one that failed says why.
				if wctx.Err() == nil {
					if err == nil {
						err = domain.Unavailable("the watch ended")
					}
					fail(id, err)
				}
				stop(id, self)
			}(m.ID, m.query())
		}
	}
}
