package kube

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"

	"github.com/go-logr/logr"
	"k8s.io/apimachinery/pkg/util/httpstream"
	"k8s.io/client-go/tools/portforward"
	"k8s.io/client-go/transport/spdy"
	"k8s.io/klog/v2"

	"github.com/harbur/kubernetic-portal/backend/internal/domain"
)

// PortForward is `kubectl port-forward` to one pod: client-go's port
// forwarder, over WebSockets, or SPDY where the API server is older than 1.30.
func (c *Cluster) PortForward(ctx context.Context, pod domain.ObjectRef, address string, local, remote int, ready func(int), connErr func(error)) error {
	url := c.typed.CoreV1().RESTClient().Post().
		Resource("pods").Namespace(pod.Namespace).Name(pod.Name).SubResource("portforward").URL()
	transport, upgrader, err := spdy.RoundTripperFor(c.config)
	if err != nil {
		return c.toDomain(err)
	}
	dialer := spdy.NewDialer(upgrader, &http.Client{Transport: transport}, http.MethodPost, url)
	ws, err := portforward.NewSPDYOverWebsocketDialer(url, c.config)
	if err != nil {
		return c.toDomain(err)
	}
	dialer = portforward.NewFallbackDialer(ws, dialer, func(err error) bool {
		return httpstream.IsUpgradeFailure(err) || httpstream.IsHTTPSProxyError(err)
	})

	// The forwarder reports a connection that fails to its logger.
	fctx, cancel := context.WithCancel(klog.NewContext(ctx, logr.New(errorSink{fn: connErr})))
	defer cancel()
	readyc := make(chan struct{})
	pf, err := portforward.NewOnAddressesWithContext(fctx, dialer, []string{address}, []string{fmt.Sprintf("%d:%d", local, remote)}, readyc, io.Discard, io.Discard)
	if err != nil {
		return domain.BadRequest("%v", err)
	}
	var wg sync.WaitGroup
	wg.Go(func() {
		select {
		case <-readyc:
			if ports, err := pf.GetPorts(); err == nil && len(ports) == 1 {
				ready(int(ports[0].Local))
			}
		case <-fctx.Done():
		}
	})
	err = pf.ForwardPorts()
	cancel()
	wg.Wait()
	if ctx.Err() != nil {
		return nil
	}
	if err != nil && strings.Contains(err.Error(), "unable to listen") {
		return domain.Conflict("port %d on %s is in use", local, address)
	}
	if err != nil && !errors.Is(err, portforward.ErrLostConnectionToPod) {
		return c.toDomain(err)
	}
	return err
}

// errorSink is a logger that hears only errors.
type errorSink struct{ fn func(error) }

func (errorSink) Init(logr.RuntimeInfo)    {}
func (errorSink) Enabled(int) bool         { return false }
func (errorSink) Info(int, string, ...any) {}
func (s errorSink) Error(err error, msg string, _ ...any) {
	if err != nil {
		s.fn(fmt.Errorf("%s: %w", strings.ToLower(msg[:1])+msg[1:], err))
	}
}
func (s errorSink) WithValues(...any) logr.LogSink { return s }
func (s errorSink) WithName(string) logr.LogSink   { return s }
