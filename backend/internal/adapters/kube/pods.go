package kube

import (
	"bufio"
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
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

func (c *Cluster) FollowLogs(ctx context.Context, ref domain.ObjectRef, container string, since time.Time, tail int, fn func(string)) error {
	lines := int64(tail)
	opts := &corev1.PodLogOptions{Container: container, Follow: true, Timestamps: true, TailLines: &lines}
	if !since.IsZero() {
		t := metav1.NewTime(since)
		opts.SinceTime = &t
	}
	stream, err := c.typed.CoreV1().Pods(ref.Namespace).GetLogs(ref.Name, opts).Stream(ctx)
	if err != nil {
		return c.toDomain(err)
	}
	defer stream.Close()
	sc := bufio.NewScanner(stream)
	sc.Buffer(make([]byte, 64*1024), maxLogLine)
	for sc.Scan() {
		fn(sc.Text())
	}
	if err := sc.Err(); err != nil && ctx.Err() == nil {
		return c.toDomain(err)
	}
	return nil
}

// maxLogLine is the longest log line FollowLogs passes on; a longer one ends the stream.
const maxLogLine = 1 << 20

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
