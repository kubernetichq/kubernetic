package kube

import (
	"context"
	"errors"
	"net/http"
	"strings"

	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/util/httpstream"
	"k8s.io/client-go/kubernetes/scheme"
	"k8s.io/client-go/tools/remotecommand"
	utilexec "k8s.io/client-go/util/exec"

	"github.com/dkapanidis/kubernetic-idp/backend/internal/domain"
)

func (c *Cluster) Logs(ctx context.Context, ref domain.ObjectRef, container string, tail int) ([]string, error) {
	lines := int64(tail)
	raw, err := c.typed.CoreV1().Pods(ref.Namespace).GetLogs(ref.Name, &corev1.PodLogOptions{
		Container: container, TailLines: &lines, Timestamps: true,
	}).DoRaw(ctx)
	if err != nil {
		return nil, c.toDomain(err)
	}
	text := strings.TrimRight(string(raw), "\n")
	if text == "" {
		return []string{}, nil
	}
	return strings.Split(text, "\n"), nil
}

func (c *Cluster) Exec(ctx context.Context, ref domain.ObjectRef, container string, command []string, streams domain.ExecStreams) (int, error) {
	req := c.typed.CoreV1().RESTClient().Post().
		Resource("pods").Namespace(ref.Namespace).Name(ref.Name).SubResource("exec").
		VersionedParams(&corev1.PodExecOptions{
			Container: container, Command: command, Stdin: true, Stdout: true, TTY: true,
		}, scheme.ParameterCodec)
	ws, err := remotecommand.NewWebSocketExecutor(c.config, http.MethodGet, req.URL().String())
	if err != nil {
		return 0, c.toDomain(err)
	}
	spdy, err := remotecommand.NewSPDYExecutor(c.config, http.MethodPost, req.URL())
	if err != nil {
		return 0, c.toDomain(err)
	}
	// API servers before 1.30 only speak SPDY.
	exec, err := remotecommand.NewFallbackExecutor(ws, spdy, func(err error) bool {
		return httpstream.IsUpgradeFailure(err) || httpstream.IsHTTPSProxyError(err)
	})
	if err != nil {
		return 0, c.toDomain(err)
	}
	err = exec.StreamWithContext(ctx, remotecommand.StreamOptions{
		Stdin: streams.Stdin, Stdout: streams.Stdout, Tty: true,
		TerminalSizeQueue: sizeQueue(streams.Resize),
	})
	var exit utilexec.ExitError
	if errors.As(err, &exit) {
		return exit.ExitStatus(), nil
	}
	if err != nil {
		return 0, c.toDomain(err)
	}
	return 0, nil
}

type sizeQueue <-chan domain.TerminalSize

func (q sizeQueue) Next() *remotecommand.TerminalSize {
	s, ok := <-q
	if !ok {
		return nil
	}
	return &remotecommand.TerminalSize{Width: s.Cols, Height: s.Rows}
}
