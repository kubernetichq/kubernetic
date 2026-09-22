package http

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"sync"

	"github.com/coder/websocket"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/app"
	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

// execHandler runs a shell in a container over a WebSocket. The process's
// output goes out as binary messages; everything else is a JSON text message:
//
//	client → server  {"type":"stdin","data":"ls\r"}  {"type":"resize","cols":80,"rows":24}
//	server → client  {"type":"open"}  {"type":"exit","code":0}
//	                 {"type":"error","status":403,"reason":"Forbidden","message":"…"}
type execHandler struct {
	svc *app.Service
}

type execMessage struct {
	Type    string `json:"type"`
	Data    string `json:"data,omitempty"`
	Cols    uint16 `json:"cols,omitempty"`
	Rows    uint16 `json:"rows,omitempty"`
	Code    *int   `json:"code,omitempty"`
	Status  int    `json:"status,omitempty"`
	Reason  string `json:"reason,omitempty"`
	Message string `json:"message,omitempty"`
}

func (h *execHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	ref := domain.ObjectRef{
		TypeRef:   domain.TypeRef{Cluster: r.PathValue("cluster"), Version: "v1", Resource: "pods"},
		Namespace: r.PathValue("namespace"),
		Name:      r.PathValue("name"),
	}
	// Accept checks that the page opening it is served from this same host.
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer conn.CloseNow()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	var mu sync.Mutex
	send := func(typ websocket.MessageType, p []byte) error {
		mu.Lock()
		defer mu.Unlock()
		return conn.Write(ctx, typ, p)
	}
	sendJSON := func(m execMessage) {
		raw, _ := json.Marshal(m)
		_ = send(websocket.MessageText, raw)
	}

	stdin, stdinW := io.Pipe()
	resize := make(chan domain.TerminalSize, 8)
	go func() {
		defer cancel()
		defer close(resize)
		defer stdinW.Close()
		for {
			_, raw, err := conn.Read(ctx)
			if err != nil {
				return
			}
			var m execMessage
			if json.Unmarshal(raw, &m) != nil {
				continue
			}
			switch m.Type {
			case "stdin":
				if _, err := stdinW.Write([]byte(m.Data)); err != nil {
					return
				}
			case "resize":
				select {
				case resize <- domain.TerminalSize{Cols: m.Cols, Rows: m.Rows}:
				default: // A burst of resizes: the next one will do.
				}
			}
		}
	}()

	stdout := writerFunc(func(p []byte) (int, error) {
		if err := send(websocket.MessageBinary, p); err != nil {
			return 0, err
		}
		return len(p), nil
	})
	code, err := h.svc.Exec(ctx, ref, q.Get("container"), q["command"],
		domain.ExecStreams{Stdin: stdin, Stdout: stdout, Resize: resize},
		func() { sendJSON(execMessage{Type: "open"}) })
	if err != nil {
		e := domain.AsError(err)
		sendJSON(execMessage{Type: "error", Status: e.Status, Reason: e.Reason, Message: e.Message})
	} else {
		sendJSON(execMessage{Type: "exit", Code: &code})
	}
	conn.Close(websocket.StatusNormalClosure, "")
}

type writerFunc func([]byte) (int, error)

func (f writerFunc) Write(p []byte) (int, error) { return f(p) }
