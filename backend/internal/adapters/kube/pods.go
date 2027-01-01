package kube

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes/scheme"
	"k8s.io/client-go/tools/remotecommand"
	utilexec "k8s.io/client-go/util/exec"
	"k8s.io/streaming/pkg/httpstream"

	"github.com/kubernetichq/kubernetic/backend/internal/domain"
)

func (c *Cluster) Logs(ctx context.Context, ref domain.ObjectRef, container string, previous bool, tail int) ([]string, error) {
	lines := int64(tail)
	raw, err := c.typed.CoreV1().Pods(ref.Namespace).GetLogs(ref.Name, &corev1.PodLogOptions{
		Container: container, Previous: previous, TailLines: &lines, Timestamps: true,
	}).DoRaw(ctx)
	if err != nil {
		return nil, c.toDomain(err)
	}
	out := []string{}
	_ = eachLine(bytes.NewReader(raw), func(line string) { out = append(out, line) })
	return out, nil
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
	if err := eachLine(stream, fn); err != nil && ctx.Err() == nil {
		return c.toDomain(err)
	}
	return nil
}

// A log line longer than maxLogLine bytes is cut there and marked, so one
// runaway line (a base64 blob, a minified dump) can't swamp the browser.
const (
	maxLogLine    = 64 * 1024
	truncatedMark = " …[line truncated]"
)

// eachLine calls fn with each line of r, without its line ending, cutting
// lines longer than maxLogLine. It returns at the end of r, or on a read error.
func eachLine(r io.Reader, fn func(string)) error {
	br := bufio.NewReaderSize(r, maxLogLine)
	for {
		line, err := br.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			cut := string(line) + truncatedMark
			// Skip the rest of it.
			for errors.Is(err, bufio.ErrBufferFull) {
				_, err = br.ReadSlice('\n')
			}
			fn(cut)
		} else if len(line) > 0 {
			fn(strings.TrimRight(string(line), "\r\n"))
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
	}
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
