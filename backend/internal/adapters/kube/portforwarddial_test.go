package kube

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	gwebsocket "github.com/gorilla/websocket"
	"k8s.io/apimachinery/pkg/util/httpstream"
	httpstreamspdy "k8s.io/apimachinery/pkg/util/httpstream/spdy"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/portforward"
)

const forwardProtocol = "portforward.k8s.io"

// forwardServer takes port forwards as an API server does, over WebSockets
// (GET) and SPDY (POST), and answers pings.
func forwardServer(t *testing.T) *httptest.Server {
	streams := func(httpstream.Stream, <-chan struct{}) error { return nil }
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			up := gwebsocket.Upgrader{Subprotocols: []string{"SPDY/3.1+" + forwardProtocol}}
			ws, err := up.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			conn, err := httpstreamspdy.NewServerConnection(portforward.NewTunnelingConnection("server", ws), streams)
			if err == nil {
				<-conn.CloseChan()
			}
			return
		}
		if r.URL.Path == "/refused" {
			http.Error(w, "not here", http.StatusForbidden)
			return
		}
		if _, err := httpstream.Handshake(r, w, []string{forwardProtocol}); err != nil {
			return
		}
		if conn := httpstreamspdy.NewResponseUpgrader().UpgradeResponse(w, r, streams); conn != nil {
			<-conn.CloseChan()
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

// network relays to addr until it is cut: then it drops everything and
// closes nothing, as a laptop's does when it changes network.
type network struct {
	cut  atomic.Bool
	addr string
}

func startNetwork(t *testing.T, to string) *network {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	n := &network{addr: l.Addr().String()}
	relay := func(dst, src net.Conn) {
		buf := make([]byte, 4096)
		for {
			c, err := src.Read(buf)
			if err != nil {
				_ = dst.Close()
				return
			}
			if !n.cut.Load() {
				_, _ = dst.Write(buf[:c])
			}
		}
	}
	go func() {
		for {
			in, err := l.Accept()
			if err != nil {
				return
			}
			out, err := net.Dial("tcp", to)
			if err != nil {
				_ = in.Close()
				return
			}
			go relay(out, in)
			go relay(in, out)
		}
	}()
	return n
}

func TestPortForwardDialersNoticeSilence(t *testing.T) {
	const silence = 300 * time.Millisecond
	dialers := map[string]func(context.Context, *url.URL, *rest.Config) httpstream.Dialer{
		"WebSocket": func(ctx context.Context, u *url.URL, c *rest.Config) httpstream.Dialer {
			return &webSocketDialer{ctx: ctx, url: u, config: c, silence: silence}
		},
		"SPDY": func(ctx context.Context, u *url.URL, c *rest.Config) httpstream.Dialer {
			return &spdyDialer{ctx: ctx, url: u, config: c, silence: silence}
		},
	}
	for name, dialer := range dialers {
		t.Run(name, func(t *testing.T) {
			srv := forwardServer(t)
			n := startNetwork(t, strings.TrimPrefix(srv.URL, "http://"))
			u := &url.URL{Scheme: "http", Host: n.addr}
			conn, protocol, err := dialer(t.Context(), u, &rest.Config{Host: u.String()}).Dial(forwardProtocol)
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			if protocol != forwardProtocol {
				t.Errorf("protocol %q", protocol)
			}
			// Idle, but its pings are answered.
			select {
			case <-conn.CloseChan():
				t.Fatal("closed while the network was there")
			case <-time.After(3 * silence):
			}
			n.cut.Store(true)
			select {
			case <-conn.CloseChan():
			case <-time.After(10 * silence):
				t.Fatal("still open with the network gone")
			}
		})
	}
}

func TestSPDYDialerSaysWhyItWasRefused(t *testing.T) {
	u, _ := url.Parse(forwardServer(t).URL + "/refused")
	_, _, err := (&spdyDialer{ctx: t.Context(), url: u, config: &rest.Config{}, silence: time.Second}).Dial(forwardProtocol)
	if err == nil || !strings.Contains(err.Error(), "not here") {
		t.Errorf("err = %v, want the server's", err)
	}
}

// A forward stopped while it connects to what never answers stops at once.
func TestPortForwardDialEndsWithItsContext(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go io.Copy(io.Discard, c) //nolint:errcheck
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	u := &url.URL{Scheme: "http", Host: l.Addr().String()}
	done := make(chan error, 1)
	go func() {
		_, _, err := (&webSocketDialer{ctx: ctx, url: u, config: &rest.Config{}, silence: time.Minute}).Dial(forwardProtocol)
		done <- err
	}()
	select {
	case err := <-done:
		if err == nil {
			t.Error("connected to nothing")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("still connecting")
	}
}
