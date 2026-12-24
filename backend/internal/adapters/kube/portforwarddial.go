package kube

import (
	"bufio"
	"context"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"k8s.io/apimachinery/pkg/util/httpstream"
	httpstreamspdy "k8s.io/apimachinery/pkg/util/httpstream/spdy"
	constants "k8s.io/apimachinery/pkg/util/portforward"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/portforward"
	"k8s.io/client-go/transport/spdy"
	"k8s.io/client-go/transport/websocket"
)

const (
	// portForwardPing is how often a port forward pings the other end.
	portForwardPing = 10 * time.Second
	// portForwardSilence is how long it hears nothing, not even an answer to
	// its pings, before its connection is taken for lost: after a sleep or a
	// change of network, nothing else says so for many minutes.
	portForwardSilence = 3 * portForwardPing
	// portForwardDial bounds connecting.
	portForwardDial = 30 * time.Second
)

// lossyConn is a connection whose reads fail once it has been silent for
// that long. client-go's port forwarder pings, but waits for the answer
// forever; the read that fails is what closes it.
type lossyConn struct {
	net.Conn
	silence time.Duration
}

func (c lossyConn) Read(p []byte) (int, error) {
	if err := c.SetReadDeadline(time.Now().Add(c.silence)); err != nil {
		return 0, err
	}
	return c.Conn.Read(p)
}

// webSocketDialer is client-go's NewSPDYOverWebsocketDialer, over a
// lossyConn, and connecting only while ctx lasts.
type webSocketDialer struct {
	ctx     context.Context
	url     *url.URL
	config  *rest.Config
	silence time.Duration
}

func (d *webSocketDialer) Dial(protocols ...string) (httpstream.Connection, string, error) {
	transport, holder, err := websocket.RoundTripperFor(d.config)
	if err != nil {
		return nil, "", err
	}
	ctx, cancel := context.WithTimeout(d.ctx, portForwardDial)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, d.url.String(), nil)
	if err != nil {
		return nil, "", err
	}
	tunneled := make([]string, len(protocols))
	for i, p := range protocols {
		tunneled[i] = constants.WebsocketsSPDYTunnelingPrefix + p
	}
	ws, err := websocket.Negotiate(transport, holder, req, tunneled...)
	if err != nil {
		return nil, "", err
	}
	tunnel := portforward.NewTunnelingConnection("client", ws)
	conn, err := httpstreamspdy.NewClientConnectionWithPings(lossyConn{tunnel, d.silence}, min(portForwardPing, d.silence/3))
	return conn, strings.TrimPrefix(ws.Subprotocol(), constants.WebsocketsSPDYTunnelingPrefix), err
}

// spdyDialer is client-go's spdy.NewDialer, over a lossyConn, and connecting
// only while ctx lasts: for API servers that refuse the WebSocket.
type spdyDialer struct {
	ctx     context.Context
	url     *url.URL
	config  *rest.Config
	silence time.Duration
}

func (d *spdyDialer) Dial(protocols ...string) (httpstream.Connection, string, error) {
	tlsConfig, err := rest.TLSConfigFor(d.config)
	if err != nil {
		return nil, "", err
	}
	proxy := http.ProxyFromEnvironment
	if d.config.Proxy != nil {
		proxy = d.config.Proxy
	}
	rt, err := httpstreamspdy.NewRoundTripperWithConfig(httpstreamspdy.RoundTripperConfig{TLS: tlsConfig, Proxier: proxy})
	if err != nil {
		return nil, "", err
	}
	upgrader := &lossyUpgrader{SpdyRoundTripper: rt, silence: d.silence}
	transport, err := rest.HTTPWrappersForConfig(d.config, upgrader)
	if err != nil {
		return nil, "", err
	}
	ctx, cancel := context.WithTimeout(d.ctx, portForwardDial)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.url.String(), nil)
	if err != nil {
		return nil, "", err
	}
	return spdy.Negotiate(upgrader, &http.Client{Transport: transport}, req, protocols...)
}

// lossyUpgrader is SpdyRoundTripper with the connection it dials a lossyConn.
type lossyUpgrader struct {
	*httpstreamspdy.SpdyRoundTripper
	silence time.Duration
	conn    net.Conn
}

func (u *lossyUpgrader) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	req.Header.Add(httpstream.HeaderConnection, httpstream.HeaderUpgrade)
	req.Header.Add(httpstream.HeaderUpgrade, httpstreamspdy.HeaderSpdy31)
	conn, err := u.Dial(req)
	if err != nil {
		return nil, err
	}
	conn = lossyConn{conn, u.silence}
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		_ = conn.Close()
		return nil, err
	}
	u.conn = conn
	return resp, nil
}

func (u *lossyUpgrader) NewConnection(resp *http.Response) (httpstream.Connection, error) {
	if resp.StatusCode != http.StatusSwitchingProtocols || !httpstream.IsUpgradeRequest(&http.Request{Header: resp.Header}) {
		// It reads the refusal.
		defer u.conn.Close()
		return u.SpdyRoundTripper.NewConnection(resp)
	}
	return httpstreamspdy.NewClientConnectionWithPings(u.conn, min(portForwardPing, u.silence/3))
}
