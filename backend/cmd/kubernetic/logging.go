package main

import (
	"context"
	"errors"
	"io"
	"os"

	"github.com/go-logr/logr"
	"k8s.io/klog/v2"
	"k8s.io/klog/v2/textlogger"
)

// quietCanceled is where client-go logs, as klog prints it, less the errors
// of requests their caller gave up on: the browser cancels what a screen no
// longer shows, and client-go logs each one cut short while it read the
// cluster's answer.
func quietCanceled() { quietCanceledTo(os.Stderr) }

// quietCanceledTo is quietCanceled, written to w.
func quietCanceledTo(w io.Writer) {
	sink := textlogger.NewLogger(textlogger.NewConfig(textlogger.Output(w))).GetSink()
	klog.SetLogger(logr.New(newCanceledFilter(sink)))
}

type canceledFilter struct{ sink logr.LogSink }

func newCanceledFilter(sink logr.LogSink) logr.LogSink { return canceledFilter{sink} }

// Init tells the sink its caller is one frame further up: past the filter's own.
func (f canceledFilter) Init(info logr.RuntimeInfo) {
	info.CallDepth++
	f.sink.Init(info)
}

func (f canceledFilter) Enabled(level int) bool { return f.sink.Enabled(level) }
func (f canceledFilter) Info(level int, msg string, kv ...any) {
	f.sink.Info(level, msg, kv...)
}

func (f canceledFilter) Error(err error, msg string, kv ...any) {
	if errors.Is(err, context.Canceled) {
		return
	}
	f.sink.Error(err, msg, kv...)
}

// WithCallDepth keeps the line a log names its caller's, not logr's.
func (f canceledFilter) WithCallDepth(depth int) logr.LogSink {
	if d, ok := f.sink.(logr.CallDepthLogSink); ok {
		return canceledFilter{d.WithCallDepth(depth)}
	}
	return f
}

func (f canceledFilter) WithValues(kv ...any) logr.LogSink {
	return canceledFilter{f.sink.WithValues(kv...)}
}

func (f canceledFilter) WithName(name string) logr.LogSink {
	return canceledFilter{f.sink.WithName(name)}
}
