package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/go-logr/logr"
	"k8s.io/klog/v2/textlogger"
)

func TestCanceledFilter(t *testing.T) {
	var out bytes.Buffer
	sink := textlogger.NewLogger(textlogger.NewConfig(textlogger.Output(&out))).GetSink()
	log := logr.New(newCanceledFilter(sink)).WithValues("cluster", "hub")

	log.Error(fmt.Errorf("reading: %w", context.Canceled), "Unexpected error when reading response body")
	if out.Len() > 0 {
		t.Errorf("a canceled request logged %q, want nothing", out.String())
	}

	log.Error(errors.New("connection reset"), "Unexpected error when reading response body")
	if got := out.String(); !strings.Contains(got, "connection reset") || !strings.Contains(got, "logging_test.go:") {
		t.Errorf("logged %q, want the error, from this file", got)
	}
}
